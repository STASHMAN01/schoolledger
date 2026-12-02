import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { logAudit } from "@/lib/audit";
import { saDateParts } from "@/lib/autoReminders";
import { StationeryError, feeStatus, itemProgress } from "@/lib/stationery";
import { classFor, parseYear } from "@/lib/stationeryAccess";

// Stationery for one class and year (docs/PLAN.md "Stationery"): the list
// and how every child in the class stands. PUT saves the list.

type Params = { params: Promise<{ organizationId: string }> };

const thisYear = () => Number(saDateParts(new Date()).isoDate.slice(0, 4));

function fail(err: unknown) {
  if (err instanceof StationeryError) return NextResponse.json({ error: err.message }, { status: err.status });
  return handleApiError(err);
}

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const who = await requireMembership(organizationId, "VIEW_CENTRE");
    const categoryId = classFor(who, req.nextUrl.searchParams.get("categoryId"));
    const year = parseYear(req.nextUrl.searchParams.get("year"), thisYear());
    const canSeeMoney = who.permissions.includes("VIEW_MONEY");

    const cls = await db.category.findFirst({ where: { id: categoryId, organizationId, deletedAt: null }, select: { id: true, name: true } });
    if (!cls) return NextResponse.json({ error: "Not found." }, { status: 404 });

    const list = await db.stationeryList.findUnique({
      where: { categoryId_year: { categoryId, year } },
      include: {
        items: { where: { removedAt: null }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] },
        files: { where: { status: "ACTIVE" }, select: { id: true, contentType: true, caption: true } },
      },
    });
    const children = await db.child.findMany({
      where: { organizationId, categoryId, archived: false, deletedAt: null, OR: [{ exitDate: null }, { exitDate: { gte: new Date(Date.UTC(year, 0, 1)) } }] },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        stationeryChoices: { where: { year }, include: { planEntry: true } },
        stationeryDeliveries: {
          where: { list: { year } },
          orderBy: { date: "desc" },
          select: { date: true, lines: { select: { itemId: true, quantity: true } } },
        },
      },
    });

    return NextResponse.json({
      year,
      class: cls,
      list: list
        ? {
            id: list.id,
            hasFee: (list.feeCents ?? 0) > 0,
            ...(canSeeMoney ? { feeCents: list.feeCents } : {}),
            notes: list.notes,
            items: list.items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, notes: i.notes })),
            files: list.files,
          }
        : null,
      children: children.map((c) => {
        const choice = c.stationeryChoices[0] ?? null;
        const progress = list ? itemProgress(list.items, c.stationeryDeliveries.flatMap((d) => d.lines)) : [];
        return {
          id: c.id,
          name: `${c.firstName} ${c.lastName}`,
          choice: choice?.option ?? null,
          feeStatus: choice?.option === "FEE" ? feeStatus(choice.planEntry) : null,
          itemsComplete: progress.filter((p) => p.missing === 0).length,
          itemsTotal: progress.length,
          missingCount: progress.reduce((s, p) => s + p.missing, 0),
          dropOffs: c.stationeryDeliveries.length,
          lastDropOff: c.stationeryDeliveries[0]?.date.toISOString().slice(0, 10) ?? null,
        };
      }),
    });
  } catch (err) {
    return fail(err);
  }
}

const itemSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, "Every item needs a name.").max(200),
  quantity: z.number().int().min(1).max(100),
  notes: z.string().trim().max(300).optional().nullable(),
});
const putSchema = z.object({
  categoryId: z.string().optional(),
  year: z.number().int().min(2020).max(2100),
  feeCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  items: z.array(itemSchema).max(150),
});

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const who = await requireMembership(organizationId, "VIEW_CENTRE");
    const body = putSchema.parse(await req.json());
    const categoryId = classFor(who, body.categoryId);
    if (body.feeCents !== undefined && !who.permissions.includes("VIEW_MONEY")) {
      return NextResponse.json({ error: "Only someone who handles fees can set the stationery fee." }, { status: 403 });
    }
    if (who.role !== "TEACHER" && !who.permissions.includes("MANAGE_CHILDREN") && !who.permissions.includes("MANAGE_CLASSES")) {
      return NextResponse.json({ error: "Not allowed for your role." }, { status: 403 });
    }
    const cls = await db.category.findFirst({ where: { id: categoryId, organizationId, deletedAt: null }, select: { id: true } });
    if (!cls) return NextResponse.json({ error: "Class not found." }, { status: 404 });

    const list = await db.$transaction(async (tx) => {
      const saved = await tx.stationeryList.upsert({
        where: { categoryId_year: { categoryId, year: body.year } },
        create: {
          organizationId,
          categoryId,
          year: body.year,
          feeCents: body.feeCents ?? null,
          notes: body.notes ?? null,
          createdByUserId: who.userId,
        },
        update: {
          ...(body.feeCents !== undefined ? { feeCents: body.feeCents } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
        },
      });
      const existing = await tx.stationeryItem.findMany({ where: { listId: saved.id, removedAt: null }, select: { id: true } });
      const keep = new Set(body.items.map((i) => i.id).filter(Boolean));
      // Items taken off the list are kept, marked removed, so earlier
      // drop-offs of them still show.
      const removed = existing.filter((e) => !keep.has(e.id)).map((e) => e.id);
      if (removed.length) await tx.stationeryItem.updateMany({ where: { id: { in: removed } }, data: { removedAt: new Date() } });
      for (const [i, item] of body.items.entries()) {
        const data = { name: item.name, quantity: item.quantity, notes: item.notes || null, sortOrder: i };
        if (item.id && existing.some((e) => e.id === item.id)) {
          await tx.stationeryItem.update({ where: { id: item.id }, data });
        } else {
          await tx.stationeryItem.create({ data: { ...data, listId: saved.id } });
        }
      }
      return saved;
    });

    await logAudit({
      organizationId,
      userId: who.userId,
      action: "stationery.listSaved",
      entityType: "StationeryList",
      entityId: list.id,
      metadata: { year: body.year, items: body.items.length },
    });
    // The saved items, with their ids, so the editor's next save updates
    // them instead of adding them again (which would reset drop-offs).
    const items = await db.stationeryItem.findMany({
      where: { listId: list.id, removedAt: null },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, quantity: true, notes: true },
    });
    return NextResponse.json({ ok: true, listId: list.id, items });
  } catch (err) {
    return fail(err);
  }
}
