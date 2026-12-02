import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { logAudit } from "@/lib/audit";
import { saDateParts } from "@/lib/autoReminders";
import { schoolDateValue } from "@/lib/dailySummary";
import { StationeryError } from "@/lib/stationery";
import { childFor, listForChild } from "@/lib/stationeryAccess";

// Record a drop-off: the items a parent brought on one day (photos are
// added to it afterwards through /uploads, kind STATIONERY).

type Params = { params: Promise<{ organizationId: string; childId: string }> };
const schema = z.object({
  year: z.number().int().min(2020).max(2100),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().trim().max(1000).optional().nullable(),
  lines: z
    .array(z.object({ itemId: z.string().min(1), quantity: z.number().int().min(1).max(100), note: z.string().trim().max(200).optional().nullable() }))
    .min(1, "Tick at least one item.")
    .max(150),
});

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId } = await params;
    const who = await requireMembership(organizationId, "VIEW_CENTRE");
    const body = schema.parse(await req.json());
    const child = await childFor(organizationId, childId, who);
    const list = await listForChild(organizationId, child, body.year);
    if (!list) return NextResponse.json({ error: `There's no ${body.year} stationery list for this child's class yet.` }, { status: 400 });

    const today = saDateParts(new Date()).isoDate;
    const date = body.date ?? today;
    if (date > today) return NextResponse.json({ error: "The date can't be in the future." }, { status: 400 });

    const items = await db.stationeryItem.findMany({ where: { listId: list.id, id: { in: body.lines.map((l) => l.itemId) } }, select: { id: true } });
    if (items.length !== new Set(body.lines.map((l) => l.itemId)).size) {
      return NextResponse.json({ error: "Some of those items aren't on this list. Reload and try again." }, { status: 400 });
    }

    const delivery = await db.stationeryDelivery.create({
      data: {
        organizationId,
        childId,
        listId: list.id,
        date: schoolDateValue(date),
        note: body.note || null,
        recordedByUserId: who.userId,
        lines: { create: body.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, note: l.note || null })) },
      },
    });
    await logAudit({
      organizationId,
      userId: who.userId,
      action: "stationery.dropOff",
      entityType: "Child",
      entityId: childId,
      metadata: { name: `${child.firstName} ${child.lastName}`, year: body.year, items: body.lines.length, date },
    });
    return NextResponse.json({ deliveryId: delivery.id }, { status: 201 });
  } catch (err) {
    if (err instanceof StationeryError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err);
  }
}
