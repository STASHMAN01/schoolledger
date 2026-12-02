import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { generateStatementPdf } from "./statementPdf";

// Shared between the per-child statement route and the full backup export
// (Phase 4), so both build generateStatementPdf's input the same way.

type StatementChildInput = Parameters<typeof generateStatementPdf>[1][number];

export function statementChildInclude(year: number) {
  return {
    category: true,
    creditBalance: true,
    planEntries: {
      where: { year, status: { not: "CANCELLED" as const } },
      orderBy: [{ year: "asc" as const }, { month: "asc" as const }],
      include: {
        paymentType: { select: { name: true } },
        // Actual payment date(s) applied against this charge — Dylan
        // asked for specific payment dates on the statement, not just
        // the charge period. A partially-paid entry can have more
        // than one allocation (several smaller payments over time).
        allocations: {
          select: { amountCents: true, payment: { select: { date: true } } },
          orderBy: { payment: { date: "asc" as const } },
        },
      },
    },
  } satisfies Prisma.ChildInclude;
}

export type StatementChildRow = Prisma.ChildGetPayload<{
  include: ReturnType<typeof statementChildInclude>;
}>;

export function toStatementChild(c: StatementChildRow, broughtForward?: Map<string, number>): StatementChildInput {
  return {
    broughtForwardCents: broughtForward?.get(c.id) ?? 0,
    firstName: c.firstName,
    lastName: c.lastName,
    parentName: c.parentName,
    paymentReference: c.paymentReference,
    category: c.category,
    creditBalanceCents: c.creditBalance?.amountCents ?? 0,
    entries: c.planEntries.map((e) => ({
      year: e.year,
      month: e.month,
      description: e.description,
      paymentTypeName: e.paymentType.name,
      amountDueCents: e.amountDueCents,
      amountPaidCents: e.amountPaidCents,
      status: e.status,
      paidDates: e.allocations.map((a) => a.payment.date),
    })),
  };
}

/**
 * What each child still owes from years before `year` (unpaid and part-paid
 * charges), for the "Balance brought forward" line on a statement. Same
 * rule as "who owes" (lib/billing/outstandingReminders.ts), limited to
 * earlier years.
 */
export async function broughtForwardFor(organizationId: string, childIds: string[], year: number): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (childIds.length === 0) return out;
  const rows = await db.financialPlanEntry.findMany({
    where: { organizationId, childId: { in: childIds }, year: { lt: year }, status: { in: ["OUTSTANDING", "PARTIALLY_PAID"] } },
    select: { childId: true, amountDueCents: true, amountPaidCents: true },
  });
  for (const r of rows) {
    const owed = r.amountDueCents - r.amountPaidCents;
    if (owed > 0) out.set(r.childId, (out.get(r.childId) ?? 0) + owed);
  }
  return out;
}

