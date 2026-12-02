import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { saDateParts } from "@/lib/autoReminders";
import { StationeryError, feeStatus, itemProgress } from "@/lib/stationery";
import { childFor, listForChild, parseYear } from "@/lib/stationeryAccess";

// One child's stationery for a year: the choice, what's been brought per
// item, and every drop-off with its photos (docs/PLAN.md "Stationery").

type Params = { params: Promise<{ organizationId: string; childId: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId } = await params;
    const who = await requireMembership(organizationId, "VIEW_CENTRE");
    const child = await childFor(organizationId, childId, who);
    const year = parseYear(req.nextUrl.searchParams.get("year"), Number(saDateParts(new Date()).isoDate.slice(0, 4)));
    const list = await listForChild(organizationId, child, year);
    const [items, choice, deliveries] = await Promise.all([
      list ? db.stationeryItem.findMany({ where: { listId: list.id }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }) : [],
      db.stationeryChoice.findUnique({ where: { childId_year: { childId, year } }, include: { planEntry: true, decidedBy: { select: { name: true } } } }),
      list
        ? db.stationeryDelivery.findMany({
            where: { childId, listId: list.id },
            orderBy: [{ date: "desc" }, { createdAt: "desc" }],
            include: {
              recordedBy: { select: { name: true } },
              lines: { include: { item: { select: { name: true } } } },
              photos: { where: { status: "ACTIVE" }, select: { id: true, contentType: true, caption: true } },
            },
          })
        : [],
    ]);
    const canSeeMoney = who.permissions.includes("VIEW_MONEY");
    return NextResponse.json({
      year,
      child: { id: child.id, name: `${child.firstName} ${child.lastName}`, hasParentEmail: Boolean(child.parentEmail) },
      list: list ? { id: list.id, hasFee: (list.feeCents ?? 0) > 0, ...(canSeeMoney ? { feeCents: list.feeCents } : {}) } : null,
      choice: choice
        ? {
            option: choice.option,
            decidedBy: choice.decidedBy.name,
            decidedAt: choice.decidedAt,
            feeStatus: choice.option === "FEE" ? feeStatus(choice.planEntry) : null,
            ...(canSeeMoney && choice.planEntry ? { feeDueCents: choice.planEntry.amountDueCents, feePaidCents: choice.planEntry.amountPaidCents } : {}),
          }
        : null,
      items: itemProgress(items, deliveries.flatMap((d) => d.lines)),
      deliveries: deliveries.map((d) => ({
        id: d.id,
        date: d.date.toISOString().slice(0, 10),
        note: d.note,
        recordedBy: d.recordedBy.name,
        recordedAt: d.createdAt,
        lines: d.lines.map((l) => ({ item: l.item.name, quantity: l.quantity, note: l.note })),
        photos: d.photos,
      })),
    });
  } catch (err) {
    if (err instanceof StationeryError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err);
  }
}
