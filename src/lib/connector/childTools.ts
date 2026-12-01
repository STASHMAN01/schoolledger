// Claude connector, step 6: add a child / update a child's details, e.g.
// from an enrolment form or birth certificate the user showed Claude
// (docs/PLAN.md "Claude connector"; POPIA sign-off: connector off by
// default per school, privacy policy updated, Dylan 1 Dec 2026).
// Both run the app's own code (lib/childWrite.ts): same validation, same
// fee plan, same "fill date of birth/gender from the SA ID number" rules.
// Claude must show the user the details and get a yes first; the tools
// require confirmedByUser: true as a reminder of that.
// Files (the scan itself, photos) can't come through the connector: the
// user uploads those in Crechely.

import { z } from "zod";
import { db } from "@/lib/db";
import { SITE_URL } from "@/lib/site";
import { maskIdNumber } from "@/lib/idMask";
import { hasActiveAccess } from "@/lib/billing/access";
import { ALL_PERMISSIONS } from "@/lib/permissions";
import { createChildFromRequest, updateChildFromRequest, type ChildWriter } from "@/lib/childWrite";
import { schoolClock } from "@/lib/dailySummary";
import type { ConnectorContext } from "./server";
import type { ConnectorTool, ToolResult } from "./tools";

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}
function ok(data: Record<string, unknown>): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
}
function issues(err: z.ZodError) {
  return err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
}

/** The connected owner/admin, as the app's child code expects (re-checked, not assumed). */
async function writer(ctx: ConnectorContext): Promise<ChildWriter | string> {
  const [membership, org] = await Promise.all([
    db.membership.findUnique({
      where: { userId_organizationId: { userId: ctx.userId, organizationId: ctx.organizationId } },
      select: { role: true, assignedCategoryId: true },
    }),
    db.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { subscriptionStatus: true, trialEndsAt: true, currentPeriodEnd: true },
    }),
  ]);
  if (!membership || membership.role !== "ADMIN") return "Only owners and admins can do this.";
  if (!org || !hasActiveAccess(org)) {
    return "This school is read-only because its subscription has ended, so nothing can be changed. An admin can resubscribe under Settings > Billing.";
  }
  // ADMIN always has every permission (src/lib/permissions.ts).
  return {
    userId: ctx.userId,
    role: membership.role,
    assignedCategoryId: membership.assignedCategoryId,
    permissions: ALL_PERMISSIONS,
  };
}

async function resultOf(res: Response) {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

const guardianInput = z.object({
  relationship: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  idNumber: z.string().optional(),
  phone: z.string().optional(),
  otherPhones: z.array(z.string()).max(2).optional(),
  email: z.string().optional(),
  occupation: z.string().optional(),
  address: z.string().optional(),
});
const GUARDIAN_JSON = {
  type: "object",
  properties: {
    relationship: { type: "string", description: "Mother, Father, Grandmother, Guardian…" },
    firstName: { type: "string" },
    lastName: { type: "string" },
    idNumber: { type: "string", description: "SA ID number if on the form." },
    phone: { type: "string" },
    otherPhones: { type: "array", items: { type: "string" }, maxItems: 2 },
    email: { type: "string" },
    occupation: { type: "string" },
    address: { type: "string", description: "Only if different from the child's home address." },
  },
  required: ["relationship", "firstName", "lastName"],
  additionalProperties: false,
};

const addSchema = z.object({
  className: z.string().trim().min(1),
  firstName: z.string(),
  lastName: z.string(),
  dateOfBirth: DATE.optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
  childIdNumber: z.string().optional(),
  startDate: DATE.optional(),
  guardians: z.array(guardianInput).min(1).max(2),
  billingContactIndex: z.number().int().min(0).max(1).optional(),
  allergies: z.string().optional(),
  homeAddress: z.string().optional(),
  emergencyContact: z.object({ name: z.string(), relationship: z.string().optional(), phone: z.string() }).optional(),
  allowSameName: z.boolean().optional(),
  confirmedByUser: z.literal(true),
});

const addChild: ConnectorTool = {
  name: "add_child",
  title: "Add a child",
  description:
    "Enrols a new child, e.g. from an enrolment form the user showed you. BEFORE calling: show the user every detail " +
    "you'll save (spelling, dates, ID numbers, phone numbers) and get a clear yes; then pass confirmedByUser: true. " +
    "Leave out anything not on the form; never guess. The first guardian is the billing contact unless " +
    "billingContactIndex says otherwise. The school's fees for the class are set up automatically, as in the app. " +
    "Documents and photos can't be sent here: tell the user to upload them on the child's profile (link returned).",
  inputSchema: {
    type: "object",
    properties: {
      className: { type: "string", description: "Class to enrol into (see list_classes)." },
      firstName: { type: "string" },
      lastName: { type: "string" },
      dateOfBirth: { type: "string", description: "YYYY-MM-DD. Filled from the SA ID number if left out." },
      gender: { type: "string", enum: ["MALE", "FEMALE", "OTHER"] },
      childIdNumber: { type: "string" },
      startDate: { type: "string", description: "Start date, YYYY-MM-DD. Default today." },
      guardians: { type: "array", items: GUARDIAN_JSON, minItems: 1, maxItems: 2 },
      billingContactIndex: { type: "integer", description: "0 or 1: which guardian gets statements and reminders. Default 0." },
      allergies: { type: "string" },
      homeAddress: { type: "string" },
      emergencyContact: {
        type: "object",
        description: "Must be someone other than the parents/guardians.",
        properties: { name: { type: "string" }, relationship: { type: "string" }, phone: { type: "string" } },
        required: ["name", "phone"],
        additionalProperties: false,
      },
      allowSameName: { type: "boolean", description: "Only if the user confirms it's a different child with the same name as one already enrolled." },
      confirmedByUser: { type: "boolean", const: true, description: "true only after the user said yes to the details." },
    },
    required: ["className", "firstName", "lastName", "guardians", "confirmedByUser"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  run: async (ctx, args) => {
    const parsed = addSchema.safeParse(args);
    if (!parsed.success) {
      return fail(
        parsed.error.issues.some((i) => i.path[0] === "confirmedByUser")
          ? "Show the user all the details first and get a yes, then call again with confirmedByUser: true."
          : issues(parsed.error)
      );
    }
    const input = parsed.data;
    const who = await writer(ctx);
    if (typeof who === "string") return fail(who);

    const classes = await db.category.findMany({
      where: { organizationId: ctx.organizationId, deletedAt: null, archived: false, name: { contains: input.className.trim(), mode: "insensitive" } },
      select: { id: true, name: true },
    });
    const cls = classes.find((c) => c.name.toLowerCase() === input.className.trim().toLowerCase()) ?? (classes.length === 1 ? classes[0] : null);
    if (!cls) {
      return fail(classes.length ? `"${input.className}" matches several classes: ${classes.map((c) => c.name).join(", ")}. Which one?` : `No class called "${input.className}". Use list_classes.`);
    }

    if (!input.allowSameName) {
      const same = await db.child.findFirst({
        where: {
          organizationId: ctx.organizationId,
          deletedAt: null,
          firstName: { equals: input.firstName.trim(), mode: "insensitive" },
          lastName: { equals: input.lastName.trim(), mode: "insensitive" },
        },
        select: { id: true, archived: true, category: { select: { name: true } } },
      });
      if (same) {
        return fail(
          `Not added: ${input.firstName} ${input.lastName} is already ${same.archived ? "on file (left school)" : `enrolled in ${same.category.name}`}. ` +
            "If it's the same child, use update_child instead. If it really is a different child, ask the user and call again with allowSameName: true."
        );
      }
    }

    const billing = input.guardians[input.billingContactIndex ?? 0] ?? input.guardians[0];
    const today = schoolClock((await db.organization.findUnique({ where: { id: ctx.organizationId }, select: { timezone: true } }))?.timezone ?? "Africa/Johannesburg").date;
    const res = await createChildFromRequest(
      ctx.organizationId,
      who,
      {
        categoryId: cls.id,
        firstName: input.firstName,
        lastName: input.lastName,
        parentName: `${billing.firstName} ${billing.lastName}`.trim(),
        parentPhone: billing.phone ?? "",
        parentEmail: billing.email ?? "",
        enrollmentDate: input.startDate ?? today,
        dateOfBirth: input.dateOfBirth ?? "",
        gender: input.gender ?? "",
        childIdNumber: input.childIdNumber ?? "",
        parentIdNumber: billing.idNumber ?? "",
        guardians: input.guardians.map((g) => ({
          relationship: g.relationship,
          firstName: g.firstName,
          lastName: g.lastName,
          idNumber: g.idNumber ?? "",
          phone: g.phone ?? "",
          extraPhones: g.otherPhones ?? [],
          email: g.email ?? "",
          occupation: g.occupation ?? "",
          ...(g.address ? { address: g.address } : {}),
        })),
        allergies: input.allergies,
        homeAddress: input.homeAddress,
        emergencyContactName: input.emergencyContact?.name,
        emergencyContactRelationship: input.emergencyContact?.relationship,
        emergencyContactPhone: input.emergencyContact?.phone,
      },
      { via: "Claude" }
    );
    const { ok: success, data } = await resultOf(res);
    if (!success) {
      const detail = (data.issues as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
      return fail(`Not added: ${String(data.error ?? "something went wrong")}${detail ? ` ${JSON.stringify(detail)}` : ""}`);
    }
    const child = data.child as { id: string; firstName: string; lastName: string; dateOfBirth: string | null; gender: string | null; childIdNumber: string | null };
    const siblings = (data.possibleSiblings as { firstName: string; lastName: string }[] | undefined) ?? [];
    return ok({
      added: true,
      childId: child.id,
      child: `${child.firstName} ${child.lastName}`,
      class: cls.name,
      dateOfBirth: child.dateOfBirth ? String(child.dateOfBirth).slice(0, 10) : null,
      gender: child.gender,
      childIdNumber: child.childIdNumber,
      guardiansAdded: input.guardians.length,
      ...(siblings.length ? { sameSurnameAlreadyEnrolled: siblings.map((s) => `${s.firstName} ${s.lastName}`) } : {}),
      uploadDocumentsAndPhotoHere: `${SITE_URL}/dashboard/centre/children/${child.id}`,
    });
  },
};

const updateSchema = z.object({
  childId: z.string().min(1),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  dateOfBirth: DATE.optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
  childIdNumber: z.string().optional(),
  allergies: z.string().optional(),
  homeAddress: z.string().optional(),
  billingContactPhone: z.string().optional(),
  billingContactEmail: z.string().optional(),
  emergencyContact: z.object({ name: z.string(), relationship: z.string().optional(), phone: z.string() }).optional(),
  confirmedByUser: z.literal(true),
});

const updateChild: ConnectorTool = {
  name: "update_child",
  title: "Update a child's details",
  description:
    "Corrects or fills in a child's details, e.g. from a birth certificate the user showed you. Only send the fields " +
    "that change. BEFORE calling: show the user exactly what will change (old and new) and get a yes; then pass " +
    "confirmedByUser: true. A child ID number fills in a blank date of birth/gender, as in the app. Class, fees and " +
    "start/leaving dates aren't changed here: tell the user to do that in Crechely. Same for parents' details " +
    "(other than the billing contact's phone/email) and documents.",
  inputSchema: {
    type: "object",
    properties: {
      childId: { type: "string", description: "From find_children." },
      firstName: { type: "string" },
      lastName: { type: "string" },
      dateOfBirth: { type: "string", description: "YYYY-MM-DD" },
      gender: { type: "string", enum: ["MALE", "FEMALE", "OTHER"] },
      childIdNumber: { type: "string" },
      allergies: { type: "string", description: "\"\" clears it." },
      homeAddress: { type: "string" },
      billingContactPhone: { type: "string" },
      billingContactEmail: { type: "string" },
      emergencyContact: {
        type: "object",
        properties: { name: { type: "string" }, relationship: { type: "string" }, phone: { type: "string" } },
        required: ["name", "phone"],
        additionalProperties: false,
      },
      confirmedByUser: { type: "boolean", const: true, description: "true only after the user said yes to the changes." },
    },
    required: ["childId", "confirmedByUser"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  run: async (ctx, args) => {
    const parsed = updateSchema.safeParse(args);
    if (!parsed.success) {
      return fail(
        parsed.error.issues.some((i) => i.path[0] === "confirmedByUser")
          ? "Show the user exactly what will change and get a yes, then call again with confirmedByUser: true."
          : issues(parsed.error)
      );
    }
    const input = parsed.data;
    const who = await writer(ctx);
    if (typeof who === "string") return fail(who);
    const exists = await db.child.findFirst({ where: { id: input.childId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true } });
    if (!exists) return fail("No child with that id. Use find_children.");

    const patch: Record<string, unknown> = {};
    if (input.firstName !== undefined) patch.firstName = input.firstName;
    if (input.lastName !== undefined) patch.lastName = input.lastName;
    if (input.dateOfBirth !== undefined) patch.dateOfBirth = input.dateOfBirth;
    if (input.gender !== undefined) patch.gender = input.gender;
    if (input.childIdNumber !== undefined) patch.childIdNumber = input.childIdNumber;
    if (input.allergies !== undefined) patch.allergies = input.allergies;
    if (input.homeAddress !== undefined) patch.homeAddress = input.homeAddress;
    if (input.billingContactPhone !== undefined) patch.parentPhone = input.billingContactPhone;
    if (input.billingContactEmail !== undefined) patch.parentEmail = input.billingContactEmail;
    if (input.emergencyContact) {
      patch.emergencyContactName = input.emergencyContact.name;
      patch.emergencyContactRelationship = input.emergencyContact.relationship ?? "";
      patch.emergencyContactPhone = input.emergencyContact.phone;
    }
    if (Object.keys(patch).length === 0) return fail("Nothing to change: send at least one field.");

    const { ok: success, data } = await resultOf(
      await updateChildFromRequest(ctx.organizationId, input.childId, who, patch, { via: "Claude" })
    );
    if (!success) {
      const detail = (data.issues as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
      return fail(`Not saved: ${String(data.error ?? "something went wrong")}${detail ? ` ${JSON.stringify(detail)}` : ""}`);
    }
    const child = data.child as { firstName: string; lastName: string; dateOfBirth: string | null; gender: string | null; childIdNumber: string | null };
    return ok({
      saved: true,
      changed: Object.keys(patch),
      child: `${child.firstName} ${child.lastName}`,
      dateOfBirth: child.dateOfBirth ? String(child.dateOfBirth).slice(0, 10) : null,
      gender: child.gender,
      childIdNumber: child.childIdNumber ? maskIdNumber(child.childIdNumber) : null,
      notes: (data.idNotes as string[] | undefined) ?? [],
    });
  },
};

export const CHILD_TOOLS: ConnectorTool[] = [addChild, updateChild];
