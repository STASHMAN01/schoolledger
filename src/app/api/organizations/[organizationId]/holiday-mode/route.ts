import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { logAudit } from "@/lib/audit";
import { handleApiError } from "@/lib/apiError";
import { holidayState } from "@/lib/holidayMode";
import { saDateParts } from "@/lib/autoReminders";

type Params = { params: Promise<{ organizationId: string }> };

// Holiday mode (src/lib/holidayMode.ts). Anyone in the school can see it;
// only an ADMIN can switch it (Dylan, 1 Dec 2026).
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    await requireMembership(organizationId);
    const org = await db.organization.findUnique({
      where: { id: organizationId },
      select: { holidayMode: true, holidayModeUntil: true },
    });
    return NextResponse.json({ holiday: org ? holidayState(org) : { on: false, until: null } });
  } catch (err) {
    return handleApiError(err);
  }
}

const putSchema = z.object({
  on: z.boolean(),
  // The day the school reopens (alarms back on from that morning), or none.
  until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the reopening date.")
    .nullable()
    .optional(),
});

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId, role } = await requireMembership(organizationId);
    if (role !== "ADMIN") {
      return NextResponse.json({ error: "Only an admin can switch holiday mode." }, { status: 403 });
    }
    const body = putSchema.parse(await req.json());
    const until = body.on && body.until ? new Date(`${body.until}T00:00:00Z`) : null;
    if (until && Number.isNaN(until.getTime())) {
      return NextResponse.json({ error: "That reopening date isn't a real date." }, { status: 400 });
    }
    if (until && body.until! <= saDateParts(new Date()).isoDate) {
      return NextResponse.json({ error: "The reopening date must be after today." }, { status: 400 });
    }
    const org = await db.organization.update({
      where: { id: organizationId },
      data: { holidayMode: body.on, holidayModeUntil: until },
      select: { holidayMode: true, holidayModeUntil: true },
    });
    await logAudit({
      organizationId,
      userId,
      action: body.on ? "holidayMode.on" : "holidayMode.off",
      entityType: "Organization",
      entityId: organizationId,
      metadata: { until: body.on ? (body.until ?? null) : null },
    });
    return NextResponse.json({ holiday: holidayState(org) });
  } catch (err) {
    return handleApiError(err);
  }
}
