import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMembership, TenantAccessError } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { saDateParts } from "@/lib/autoReminders";
import { FIRST_ROLLOVER_YEAR, LEAVING, newYearOverview, runNewYear } from "@/lib/billing/newYear";

// Accounting > Settings > New year (docs/PLAN.md "Year-end rollover").
// Owners/admins only. Always the current (South African) year: a year's
// months count as outstanding as soon as they exist, so next year's fees
// are only made once that year has started.

type Params = { params: Promise<{ organizationId: string }> };

const cents = z.number().int().min(0).max(100_000_000);
const runSchema = z.object({
  year: z.number().int(),
  classFees: z.record(z.string(), cents.nullable()),
  moves: z.record(z.string(), z.string()),
  reRegistrationCents: cents.nullable(),
});

async function requireAdmin(organizationId: string) {
  const m = await requireMembership(organizationId, "VIEW_MONEY");
  if (m.role !== "ADMIN") throw new TenantAccessError("Only owners and admins can start a new year.", 403);
  return m;
}

const currentYear = () => Number(saDateParts(new Date()).isoDate.slice(0, 4));

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    await requireAdmin(organizationId);
    const year = currentYear();
    if (year < FIRST_ROLLOVER_YEAR) {
      return NextResponse.json({ available: false, opensOn: `${FIRST_ROLLOVER_YEAR}-01-01`, year: FIRST_ROLLOVER_YEAR });
    }
    return NextResponse.json({ available: true, ...(await newYearOverview(organizationId, year)), leavingValue: LEAVING });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId } = await requireAdmin(organizationId);
    const body = runSchema.parse(await req.json());
    if (body.year !== currentYear() || body.year < FIRST_ROLLOVER_YEAR) {
      return NextResponse.json(
        { error: `${body.year} can only be started once it has begun, from 1 January ${body.year}.` },
        { status: 400 }
      );
    }
    const summary = await runNewYear(organizationId, userId, body);
    return NextResponse.json({ summary, overview: { available: true, ...(await newYearOverview(organizationId, body.year)) } });
  } catch (err) {
    if (err instanceof Error && /^Unknown class/.test(err.message)) {
      return NextResponse.json({ error: "One of the classes no longer exists. Reload the page." }, { status: 400 });
    }
    return handleApiError(err);
  }
}
