// Claude connector, step 2: read-only tools (docs/PLAN.md "Claude
// connector"). Only owners/admins can connect, so these return what an
// admin sees in the app, built from the same queries/helpers the app uses:
// statements from lib/billing/statementData.ts, amounts owed from
// lib/billing/outstandingReminders.ts. ID numbers are always masked, as in
// the UI. Nothing here writes to the database.

import { z } from "zod";
import { db } from "@/lib/db";
import { SITE_URL } from "@/lib/site";
import { maskIdNumber } from "@/lib/idMask";
import { formatMoneyCents } from "@/lib/money";
import { schoolClock, schoolDateRange, schoolDateValue } from "@/lib/dailySummary";
import { broughtForwardFor, statementChildInclude } from "@/lib/billing/statementData";
import { chargeLabel } from "@/lib/billing/statementPdf";
import { getOutstandingReminders } from "@/lib/billing/outstandingReminders";
import { ensurePaymentReferences } from "@/lib/billing/paymentReference";
import { signView, storageConfigured } from "@/lib/storage";
import type { ConnectorContext } from "./server";
import type { ConnectorTool, ToolContent, ToolResult } from "./tools";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

class ToolInputError extends Error {}

function reply(text: string, data: Record<string, unknown>, extra: ToolContent[] = []): ToolResult {
  return { content: [{ type: "text", text }, ...extra], structuredContent: data };
}

function json(data: Record<string, unknown>, extra: ToolContent[] = []): ToolResult {
  return reply(JSON.stringify(data, null, 2), data, extra);
}

function parse<T extends z.ZodTypeAny>(schema: T, args: Record<string, unknown>): z.infer<T> {
  const result = schema.safeParse(args);
  if (!result.success) {
    throw new ToolInputError(result.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
  }
  return result.data;
}

/** Turns a bad input or an unclear lookup into a message Claude can act on. */
function guard(run: (ctx: ConnectorContext, args: Record<string, unknown>) => Promise<ToolResult>) {
  return async (ctx: ConnectorContext, args: Record<string, unknown>): Promise<ToolResult> => {
    try {
      return await run(ctx, args);
    } catch (err) {
      if (err instanceof ToolInputError) return { content: [{ type: "text", text: err.message }], isError: true };
      throw err;
    }
  };
}

async function orgInfo(organizationId: string) {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { currencyCode: true, timezone: true },
  });
  return { currencyCode: org?.currencyCode ?? "ZAR", timezone: org?.timezone ?? "Africa/Johannesburg" };
}

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const fullName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`.trim();

/** A class by id or by name (exact, then partial; case-insensitive). Errors if unclear. */
async function resolveClass(organizationId: string, input: { classId?: string; className?: string }) {
  const where = { organizationId, deletedAt: null };
  if (input.classId) {
    const c = await db.category.findFirst({ where: { ...where, id: input.classId }, select: { id: true, name: true } });
    if (!c) throw new ToolInputError("No class with that id. Use list_classes.");
    return c;
  }
  const name = input.className?.trim();
  if (!name) throw new ToolInputError("Give classId or className.");
  const exact = await db.category.findMany({
    where: { ...where, name: { equals: name, mode: "insensitive" } },
    select: { id: true, name: true },
  });
  if (exact.length === 1) return exact[0];
  const partial = exact.length
    ? exact
    : await db.category.findMany({
        where: { ...where, name: { contains: name, mode: "insensitive" } },
        select: { id: true, name: true },
      });
  if (partial.length === 1) return partial[0];
  if (partial.length === 0) throw new ToolInputError(`No class matches "${name}". Use list_classes.`);
  throw new ToolInputError(`"${name}" matches several classes: ${partial.map((c) => c.name).join(", ")}. Which one?`);
}

async function requireChild(organizationId: string, childId: string) {
  const child = await db.child.findFirst({
    where: { id: childId, organizationId, deletedAt: null },
    select: { id: true, firstName: true, lastName: true },
  });
  if (!child) throw new ToolInputError("No child with that id. Use find_children.");
  return child;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const listClasses: ConnectorTool = {
  name: "list_classes",
  title: "List classes",
  description: "All classes at the school, with how many children are enrolled in each.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx) => {
    const classes = await db.category.findMany({
      where: { organizationId: ctx.organizationId, deletedAt: null, archived: false },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        _count: { select: { learners: { where: { archived: false, deletedAt: null } } } },
      },
    });
    return json({ classes: classes.map((c) => ({ id: c.id, name: c.name, children: c._count.learners })) });
  }),
};

const findChildrenSchema = z.object({
  query: z.string().trim().max(100).optional(),
  className: z.string().trim().max(100).optional(),
  includeArchived: z.boolean().optional(),
});

const findChildren: ConnectorTool = {
  name: "find_children",
  title: "Find children",
  description:
    "Find children by child or parent/guardian name (any part, any order), optionally within a class. " +
    "Returns ids to use with the other tools. With no query, lists the class (or the whole school, max 200).",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Child, parent or guardian name, or part of it, e.g. 'Smith' or 'Lebo M'." },
      className: { type: "string", description: "Only this class (name or part of it)." },
      includeArchived: { type: "boolean", description: "Include children who have left. Default false." },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const input = parse(findChildrenSchema, args);
    const cls = input.className ? await resolveClass(ctx.organizationId, { className: input.className }) : null;
    // Every word must match some name field (child, billing contact or a guardian).
    const words = (input.query ?? "").split(/\s+/).filter(Boolean).slice(0, 5);
    const children = await db.child.findMany({
      where: {
        organizationId: ctx.organizationId,
        deletedAt: null,
        ...(input.includeArchived ? {} : { archived: false }),
        ...(cls ? { categoryId: cls.id } : {}),
        AND: words.map((w) => ({
          OR: [
            { firstName: { contains: w, mode: "insensitive" as const } },
            { lastName: { contains: w, mode: "insensitive" as const } },
            { parentName: { contains: w, mode: "insensitive" as const } },
            { guardians: { some: { firstName: { contains: w, mode: "insensitive" as const } } } },
            { guardians: { some: { lastName: { contains: w, mode: "insensitive" as const } } } },
          ],
        })),
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      take: 200,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        parentName: true,
        archived: true,
        category: { select: { name: true } },
      },
    });
    return json({
      count: children.length,
      children: children.map((c) => ({
        id: c.id,
        name: fullName(c),
        class: c.category.name,
        billingContact: c.parentName,
        ...(c.archived ? { leftSchool: true } : {}),
      })),
    });
  }),
};

const childIdSchema = z.object({ childId: z.string().min(1) });
const CHILD_ID_INPUT = {
  type: "object",
  properties: { childId: { type: "string", description: "From find_children." } },
  required: ["childId"],
  additionalProperties: false,
};

const getChild: ConnectorTool = {
  name: "get_child",
  title: "Child details",
  description:
    "A child's profile: class, date of birth, parents/guardians and contact details, allergies, emergency contact. " +
    "ID numbers are masked (last 4 digits only).",
  inputSchema: CHILD_ID_INPUT,
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const { childId } = parse(childIdSchema, args);
    await ensurePaymentReferences(ctx.organizationId, [childId]);
    const c = await db.child.findFirst({
      where: { id: childId, organizationId: ctx.organizationId, deletedAt: null },
      include: {
        category: { select: { name: true } },
        guardians: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!c) throw new ToolInputError("No child with that id. Use find_children.");
    return json({
      id: c.id,
      name: fullName(c),
      class: c.category.name,
      leftSchool: c.archived,
      dateOfBirth: ymd(c.dateOfBirth),
      gender: c.gender,
      enrolled: ymd(c.enrollmentDate),
      exitDate: ymd(c.exitDate),
      childIdNumber: maskIdNumber(c.childIdNumber),
      billingContact: { name: c.parentName, phone: c.parentPhone, email: c.parentEmail },
      guardians: c.guardians.map((g) => ({
        relationship: g.relationship,
        name: `${g.firstName} ${g.lastName}`.trim(),
        phone: g.phone,
        otherPhones: g.extraPhones,
        email: g.email,
        occupation: g.occupation,
        idNumber: maskIdNumber(g.idNumber),
      })),
      allergies: c.allergies,
      emergencyContact: c.emergencyContactName
        ? { name: c.emergencyContactName, relationship: c.emergencyContactRelationship, phone: c.emergencyContactPhone }
        : null,
      homeAddress: c.homeAddress,
      photoConsent: c.photoConsentGiven,
      suggestedPaymentReference: c.paymentReference,
      profileLink: `${SITE_URL}/dashboard/centre/children/${c.id}`,
    });
  }),
};

const statementSchema = z.object({
  childId: z.string().min(1),
  year: z.number().int().min(2000).max(2100).optional(),
});

const getStatement: ConnectorTool = {
  name: "get_statement",
  title: "Statement",
  description:
    "A child's statement for a year: every charge with amount due, amount paid, payment dates and status, " +
    "plus totals, outstanding balance and credit. Same figures as the PDF statement in Crechely.",
  inputSchema: {
    type: "object",
    properties: {
      childId: { type: "string", description: "From find_children." },
      year: { type: "integer", description: "Defaults to the current year." },
    },
    required: ["childId"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const input = parse(statementSchema, args);
    const { currencyCode, timezone } = await orgInfo(ctx.organizationId);
    const year = input.year ?? Number(schoolClock(timezone).date.slice(0, 4));
    await ensurePaymentReferences(ctx.organizationId, [input.childId]);
    const c = await db.child.findFirst({
      where: { id: input.childId, organizationId: ctx.organizationId, deletedAt: null },
      include: statementChildInclude(year),
    });
    if (!c) throw new ToolInputError("No child with that id. Use find_children.");

    const money = (cents: number) => formatMoneyCents(cents, currencyCode);
    // Same rule as the PDF: a R0 charge with nothing paid isn't shown.
    const entries = c.planEntries.filter((e) => e.amountDueCents > 0 || e.amountPaidCents > 0);
    const totalDue = entries.reduce((s, e) => s + e.amountDueCents, 0);
    const totalPaid = entries.reduce((s, e) => s + e.amountPaidCents, 0);
    const credit = c.creditBalance?.amountCents ?? 0;
    const broughtForward = (await broughtForwardFor(ctx.organizationId, [c.id], year)).get(c.id) ?? 0;

    return json({
      child: fullName(c),
      class: c.category.name,
      billingContact: c.parentName,
      year,
      charges: entries.map((e) => ({
        charge: chargeLabel({ month: e.month, description: e.description, paymentTypeName: e.paymentType.name }),
        due: money(e.amountDueCents),
        paid: money(e.amountPaidCents),
        paidOn: e.allocations.map((a) => ymd(a.payment.date)),
        status: e.status.replace("_", " "),
      })),
      broughtForwardFromEarlierYears: money(broughtForward),
      totalCharged: money(totalDue + broughtForward),
      totalPaid: money(totalPaid),
      outstanding: money(totalDue + broughtForward - totalPaid),
      creditBalance: money(credit),
      paymentReference: c.paymentReference,
      pdf: `${SITE_URL}/api/organizations/${ctx.organizationId}/children/${c.id}/statement?year=${year}`,
    });
  }),
};

const outstandingSchema = z.object({ className: z.string().trim().max(100).optional() });

const getOutstanding: ConnectorTool = {
  name: "get_outstanding",
  title: "Who owes what",
  description:
    "Every child with an outstanding balance (school-wide or one class), largest first, with the billing contact " +
    "and when they were last reminded. Same list as the Reminders page.",
  inputSchema: {
    type: "object",
    properties: { className: { type: "string", description: "Only this class." } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const input = parse(outstandingSchema, args);
    const { currencyCode } = await orgInfo(ctx.organizationId);
    const cls = input.className ? await resolveClass(ctx.organizationId, { className: input.className }) : null;
    let rows = await getOutstandingReminders(ctx.organizationId);
    if (cls) rows = rows.filter((r) => r.categoryName === cls.name);
    const total = rows.reduce((s, r) => s + r.outstandingCents, 0);
    return json({
      ...(cls ? { class: cls.name } : {}),
      children: rows.length,
      totalOutstanding: formatMoneyCents(total, currencyCode),
      owing: rows.map((r) => ({
        childId: r.childId,
        child: r.childName,
        class: r.categoryName,
        outstanding: formatMoneyCents(r.outstandingCents, currencyCode),
        billingContact: r.parentName,
        phone: r.parentPhone,
        email: r.parentEmail,
        lastReminded: ymd(r.lastReminderSentAt),
      })),
    });
  }),
};

const paymentsSchema = z.object({
  childId: z.string().min(1).optional(),
  from: DATE.optional(),
  to: DATE.optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const listPayments: ConnectorTool = {
  name: "list_payments",
  title: "Payments",
  description:
    "Payments recorded in Crechely, newest first: date, child, amount, method, reference, receipt number. " +
    "Use it to check whether a payment is already recorded before recording it.",
  inputSchema: {
    type: "object",
    properties: {
      childId: { type: "string", description: "Only this child." },
      from: { type: "string", description: "From this date (YYYY-MM-DD), inclusive." },
      to: { type: "string", description: "Up to this date (YYYY-MM-DD), inclusive." },
      limit: { type: "integer", description: "Max rows, default 50, up to 200." },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const input = parse(paymentsSchema, args);
    const { currencyCode } = await orgInfo(ctx.organizationId);
    if (input.childId) await requireChild(ctx.organizationId, input.childId);
    const payments = await db.payment.findMany({
      where: {
        organizationId: ctx.organizationId,
        ...(input.childId ? { childId: input.childId } : {}),
        ...(input.from || input.to
          ? {
              date: {
                ...(input.from ? { gte: schoolDateValue(input.from) } : {}),
                ...(input.to ? { lt: schoolDateRange(input.to).lt } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: input.limit ?? 50,
      include: {
        child: { select: { id: true, firstName: true, lastName: true } },
        recordedBy: { select: { name: true } },
        receipt: { select: { number: true } },
      },
    });
    return json({
      count: payments.length,
      payments: payments.map((p) => ({
        id: p.id,
        date: ymd(p.date),
        childId: p.child.id,
        child: fullName(p.child),
        amount: formatMoneyCents(p.amountCents, currencyCode),
        method: p.method,
        reference: p.reference,
        notes: p.notes,
        receipt: p.receipt?.number ?? null,
        recordedBy: p.recordedBy.name,
      })),
    });
  }),
};

// Photos: each one is fetched from storage, shrunk to at most 1024px and
// returned as an image Claude can see, plus a Crechely link (opens for a
// signed-in staff member, as in the app).
const MAX_PHOTOS = 8;

async function photoImage(key: string): Promise<ToolContent | null> {
  try {
    const res = await fetch(await signView(key));
    if (!res.ok) return null;
    const input = Buffer.from(await res.arrayBuffer());
    try {
      // Loaded lazily: if the image library can't load on the server, only
      // the photos are affected, never the other tools.
      const sharp = (await import("sharp")).default;
      const out = await sharp(input).rotate().resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
      return { type: "image", data: out.toString("base64"), mimeType: "image/jpeg" };
    } catch (err) {
      console.error("[mcp] photo resize failed; sending original if small", err);
      const type = res.headers.get("content-type") ?? "";
      if (input.length <= 1_000_000 && /^image\/(jpeg|png|webp)$/.test(type)) {
        return { type: "image", data: input.toString("base64"), mimeType: type };
      }
      return null;
    }
  } catch (err) {
    console.error("[mcp] photo fetch failed", err);
    return null;
  }
}

const classDaySchema = z.object({
  className: z.string().trim().max(100).optional(),
  classId: z.string().optional(),
  date: DATE,
  includePhotos: z.boolean().optional(),
});

const getClassDay: ConnectorTool = {
  name: "get_class_day",
  title: "A class's day",
  description:
    "What a class did on a date: classwork activities (with photos), the lesson plan topic, the teacher's end-of-day " +
    "report, and who was present/absent. Photos are returned as images (up to 8) with links to open them in Crechely.",
  inputSchema: {
    type: "object",
    properties: {
      className: { type: "string", description: "Class name, e.g. 'Ducks'." },
      classId: { type: "string" },
      date: { type: "string", description: "YYYY-MM-DD" },
      includePhotos: { type: "boolean", description: "Default true." },
    },
    required: ["date"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const input = parse(classDaySchema, args);
    const cls = await resolveClass(ctx.organizationId, input);
    const date = schoolDateValue(input.date);
    const [entries, plans, summary, attendance] = await Promise.all([
      db.classworkEntry.findMany({
        where: { organizationId: ctx.organizationId, categoryId: cls.id, date },
        orderBy: { createdAt: "asc" },
        include: {
          createdBy: { select: { name: true } },
          photos: {
            where: { status: "ACTIVE" },
            orderBy: { createdAt: "asc" },
            select: { id: true, key: true, caption: true, contentType: true, child: { select: { firstName: true, lastName: true } } },
          },
        },
      }),
      db.lessonPlan.findMany({
        where: { organizationId: ctx.organizationId, categoryId: cls.id, date },
        select: { topic: true, notes: true, status: true, theme: { select: { title: true } } },
      }),
      db.dailySummary.findUnique({
        where: { categoryId_date: { categoryId: cls.id, date } },
        include: { submittedBy: { select: { name: true } } },
      }),
      db.attendanceRecord.findMany({
        where: { organizationId: ctx.organizationId, date, child: { categoryId: cls.id } },
        select: { status: true, child: { select: { firstName: true, lastName: true } } },
      }),
    ]);

    const fileLink = (id: string) => `${SITE_URL}/api/organizations/${ctx.organizationId}/files/${id}`;
    const allPhotos = entries.flatMap((e) => e.photos.filter((p) => p.contentType.startsWith("image/")));
    const images: ToolContent[] = [];
    if (input.includePhotos !== false && storageConfigured()) {
      for (const p of allPhotos.slice(0, MAX_PHOTOS)) {
        const img = await photoImage(p.key);
        if (img) images.push(img);
      }
    }

    const data = {
      class: cls.name,
      date: input.date,
      lessonPlan: plans.map((p) => ({ topic: p.topic, theme: p.theme?.title ?? null, notes: p.notes, status: p.status })),
      classwork: entries.map((e) => ({
        activity: e.activityType === "INDIVIDUAL" ? "Individual" : "Group",
        description: e.description,
        recordedBy: e.createdBy.name,
        photos: e.photos.map((p) => ({
          caption: p.caption,
          child: p.child ? fullName(p.child) : null,
          link: fileLink(p.id),
        })),
      })),
      endOfDayReport: summary
        ? {
            submittedBy: summary.submittedBy.name,
            anyoneHurt: summary.anyoneHurt,
            incidentReported: summary.incidentReported,
            noReportReason: summary.noReportReason,
            anyoneIll: summary.anyoneIll,
            illDetails: summary.illDetails,
            routineFollowed: summary.routineFollowed,
            routineNote: summary.routineNote,
            aboutTheChildren: summary.childrenNote,
            needs: summary.needsNote,
          }
        : null,
      attendance: attendance.length
        ? {
            present: attendance.filter((a) => a.status === "PRESENT").map((a) => fullName(a.child)),
            absent: attendance.filter((a) => a.status === "ABSENT").map((a) => fullName(a.child)),
          }
        : "No register taken",
      photosShown: images.length,
      photosTotal: allPhotos.length,
    };
    const nothing = entries.length === 0 && plans.length === 0 && !summary && attendance.length === 0;
    if (nothing) return reply(`Nothing was recorded for ${cls.name} on ${input.date}.`, data);
    return json(data, images);
  }),
};

const attendanceSchema = z.object({ date: DATE, className: z.string().trim().max(100).optional() });

const getAttendance: ConnectorTool = {
  name: "get_attendance",
  title: "Attendance",
  description: "Who was present and absent on a date, per class (or one class), and which classes had no register taken.",
  inputSchema: {
    type: "object",
    properties: {
      date: { type: "string", description: "YYYY-MM-DD" },
      className: { type: "string", description: "Only this class." },
    },
    required: ["date"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const input = parse(attendanceSchema, args);
    const only = input.className ? await resolveClass(ctx.organizationId, { className: input.className }) : null;
    const classes = await db.category.findMany({
      where: { organizationId: ctx.organizationId, deletedAt: null, archived: false, ...(only ? { id: only.id } : {}) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
    const records = await db.attendanceRecord.findMany({
      where: { organizationId: ctx.organizationId, date: schoolDateValue(input.date), child: { categoryId: { in: classes.map((c) => c.id) } } },
      select: { status: true, child: { select: { firstName: true, lastName: true, categoryId: true } } },
    });
    return json({
      date: input.date,
      classes: classes.map((c) => {
        const mine = records.filter((r) => r.child.categoryId === c.id);
        if (mine.length === 0) return { class: c.name, registerTaken: false };
        return {
          class: c.name,
          registerTaken: true,
          present: mine.filter((r) => r.status === "PRESENT").map((r) => fullName(r.child)),
          absent: mine.filter((r) => r.status === "ABSENT").map((r) => fullName(r.child)),
        };
      }),
    });
  }),
};

const medicineSchema = z.object({ date: DATE, childId: z.string().min(1).optional() });

const getMedicine: ConnectorTool = {
  name: "get_medicine",
  title: "Medicine",
  description: "Medicine children are on for a date (or one child), and the doses given that day.",
  inputSchema: {
    type: "object",
    properties: {
      date: { type: "string", description: "YYYY-MM-DD" },
      childId: { type: "string", description: "Only this child." },
    },
    required: ["date"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: guard(async (ctx, args) => {
    const input = parse(medicineSchema, args);
    if (input.childId) await requireChild(ctx.organizationId, input.childId);
    const day = schoolDateRange(input.date);
    const records = await db.medicineRecord.findMany({
      where: {
        organizationId: ctx.organizationId,
        ...(input.childId ? { childId: input.childId } : {}),
        startDate: { lt: day.lt },
        endDate: { gte: day.gte },
      },
      orderBy: { createdAt: "asc" },
      include: {
        child: { select: { firstName: true, lastName: true } },
        category: { select: { name: true } },
        doses: { where: { givenAt: day }, orderBy: { givenAt: "asc" }, include: { givenBy: { select: { name: true } } } },
      },
    });
    return json({
      date: input.date,
      medicine: records.map((r) => ({
        child: fullName(r.child),
        class: r.category.name,
        medicine: r.medicineName,
        reason: r.reason,
        dose: r.dose,
        route: r.route,
        frequency: r.frequency,
        times: r.scheduledTimes,
        from: ymd(r.startDate),
        to: ymd(r.endDate),
        returnedToParent: r.returnedAt ? ymd(r.returnedAt) : null,
        dosesThatDay: r.doses.map((d) => ({
          at: d.givenAt.toISOString(),
          outcome: d.outcome,
          doseGiven: d.doseGiven,
          note: d.note,
          givenBy: d.givenBy.name,
        })),
      })),
    });
  }),
};

export const READ_TOOLS: ConnectorTool[] = [
  listClasses,
  findChildren,
  getChild,
  getStatement,
  getOutstanding,
  listPayments,
  getClassDay,
  getAttendance,
  getMedicine,
];
