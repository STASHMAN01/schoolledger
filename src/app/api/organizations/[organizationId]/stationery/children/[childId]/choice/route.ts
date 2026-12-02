import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { StationeryError, feeStatus, setStationeryChoice } from "@/lib/stationery";
import { childFor, listForChild } from "@/lib/stationeryAccess";
import { db } from "@/lib/db";

// Pay the fee (adds the charge to the child's account) or bring the items
// (docs/PLAN.md "Stationery"). Teachers may record it for their own class.

type Params = { params: Promise<{ organizationId: string; childId: string }> };
const schema = z.object({ year: z.number().int().min(2020).max(2100), option: z.enum(["FEE", "ITEMS"]) });

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId } = await params;
    const who = await requireMembership(organizationId, "VIEW_CENTRE");
    const body = schema.parse(await req.json());
    const child = await childFor(organizationId, childId, who);
    const list = await db.stationeryList.findFirst({ where: { organizationId, categoryId: child.categoryId, year: body.year } })
      ?? (await listForChild(organizationId, child, body.year));
    if (!list) return NextResponse.json({ error: `There's no ${body.year} stationery list for this child's class yet.` }, { status: 400 });
    const choice = await setStationeryChoice(organizationId, who.userId, child, list, body.option);
    const entry = choice.planEntryId ? await db.financialPlanEntry.findUnique({ where: { id: choice.planEntryId } }) : null;
    return NextResponse.json({ option: choice.option, feeStatus: choice.option === "FEE" ? feeStatus(entry) : null });
  } catch (err) {
    if (err instanceof StationeryError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err);
  }
}
