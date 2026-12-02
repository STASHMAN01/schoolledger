import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { logAudit } from "@/lib/audit";
import { sendSchoolMessages } from "@/lib/schoolMail";
import { schoolReplyTo } from "@/lib/reminderSendAll";
import { itemProgress, missingLines } from "@/lib/stationery";

// "Still missing" stationery for a class, and emailing each parent the
// exact items still outstanding (Dylan, 2 Dec 2026: list + email after an
// admin's OK). Only children whose parents chose to bring the items.
// Office staff only (MANAGE_CHILDREN): teachers see the list in the class
// view but don't email parents.

type Params = { params: Promise<{ organizationId: string }> };

async function missingFor(organizationId: string, categoryId: string, year: number) {
  const list = await db.stationeryList.findUnique({
    where: { categoryId_year: { categoryId, year } },
    include: { items: true, category: { select: { name: true } } },
  });
  if (!list || list.organizationId !== organizationId) return null;
  const choices = await db.stationeryChoice.findMany({
    where: { listId: list.id, option: "ITEMS", child: { archived: false, deletedAt: null } },
    include: {
      child: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          parentName: true,
          parentEmail: true,
          stationeryDeliveries: { where: { listId: list.id }, select: { lines: { select: { itemId: true, quantity: true } } } },
        },
      },
    },
  });
  const rows = choices
    .map((c) => ({
      childId: c.child.id,
      child: `${c.child.firstName} ${c.child.lastName}`,
      firstName: c.child.firstName,
      parentName: c.child.parentName,
      email: c.child.parentEmail,
      missing: missingLines(itemProgress(list.items, c.child.stationeryDeliveries.flatMap((d) => d.lines))),
    }))
    .filter((r) => r.missing.length > 0)
    .sort((a, b) => a.child.localeCompare(b.child));
  return { list, rows };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    await requireMembership(organizationId, "MANAGE_CHILDREN");
    const categoryId = req.nextUrl.searchParams.get("categoryId") ?? "";
    const year = Number(req.nextUrl.searchParams.get("year"));
    const found = await missingFor(organizationId, categoryId, year);
    if (!found) return NextResponse.json({ error: "No stationery list for that class and year." }, { status: 404 });
    return NextResponse.json({
      class: found.list.category.name,
      year,
      children: found.rows.map((r) => ({ childId: r.childId, child: r.child, missing: r.missing, hasEmail: Boolean(r.email) })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const sendSchema = z.object({
  categoryId: z.string().min(1),
  year: z.number().int(),
  childIds: z.array(z.string()).max(500).optional(),
});

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId } = await requireMembership(organizationId, "MANAGE_CHILDREN");
    const body = sendSchema.parse(await req.json());
    const found = await missingFor(organizationId, body.categoryId, body.year);
    if (!found) return NextResponse.json({ error: "No stationery list for that class and year." }, { status: 404 });
    const org = await db.organization.findUnique({ where: { id: organizationId }, select: { name: true, contactEmail: true } });
    if (!org) return NextResponse.json({ error: "Not found." }, { status: 404 });

    const targets = found.rows.filter((r) => r.email && (!body.childIds || body.childIds.includes(r.childId)));
    const messages = targets.map((r) => {
      const greeting = `Dear ${r.parentName || "parent"},`;
      const intro = `According to our records, these stationery items for ${r.firstName} (${found.list.category.name}, ${body.year}) haven't been brought in yet:`;
      const outro = `Please bring them in when you can. If you think our records are wrong, reply to this email and we'll check the photos we took when items were dropped off.`;
      return {
        to: r.email!,
        subject: `Stationery still needed for ${r.firstName}`,
        text: `${greeting}\n\n${intro}\n\n${r.missing.map((m) => `- ${m}`).join("\n")}\n\n${outro}\n\n${org.name}`,
        html: `<p>${esc(greeting)}</p><p>${esc(intro)}</p><ul>${r.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul><p>${esc(outro)}</p><p>${esc(org.name)}</p>`,
      };
    });
    const results = await sendSchoolMessages({ schoolName: org.name, replyTo: await schoolReplyTo(organizationId, org.contactEmail) }, messages);
    const sent = results.filter((r) => r.sent).length;
    await logAudit({
      organizationId,
      userId,
      action: "stationery.remindersSent",
      entityType: "StationeryList",
      entityId: found.list.id,
      metadata: { class: found.list.category.name, year: body.year, sent, failed: results.length - sent },
    });
    return NextResponse.json({
      sent,
      failed: results.length - sent,
      noEmail: found.rows.filter((r) => !r.email && (!body.childIds || body.childIds.includes(r.childId))).map((r) => r.child),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
