// New year rollover (docs/PLAN.md "Year-end rollover", Dylan 2 Dec 2026).
//
// Fees are created a year at a time, and until now only when a child was
// enrolled, so nothing created the next year's fees for children already
// at the school. This runs from 1 January, for the current year:
//   1. set each class's monthly fee for the year,
//   2. move each class's children up to another class, or mark the class
//      as leaving (exit date 31 Dec of the year before),
//   3. create the year's monthly fees for every enrolled child, with the
//      same generator as enrolment (generateAnnualPlanForChild), so their
//      own fee overrides, start/leaving dates and credit all apply,
//   4. optionally charge an annual re-registration fee to returning
//      children (not to children who started this year: they paid
//      Registration).
// Safe to run more than once: existing months/charges are never duplicated.
// Only for the current year because a year's months all count as
// outstanding as soon as they exist (same as enrolling in January).

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { cancelEntriesAfterExit, generateAnnualPlanForChild, sweepCreditIntoOutstanding } from "@/lib/billing/financialPlan";

export const LEAVING = "LEAVING";
// Crechely went live in 2026 and that year's fees were made when children
// were added (Sept-Nov 2026). Running this for 2026 could add backdated
// months, so the first year it runs for is 2027.
export const FIRST_ROLLOVER_YEAR = 2027;
export const RE_REGISTRATION_NAME = "Re-registration";

export type NewYearInput = {
  year: number;
  classFees: Record<string, number | null>; // classId -> cents (null = no monthly fee)
  moves: Record<string, string>; // fromClassId -> toClassId | LEAVING (missing = stays)
  reRegistrationCents: number | null; // null/0 = don't charge
};

type ChildLite = { id: string; categoryId: string; enrollmentDate: Date; exitDate: Date | null };

export type ChildPlan = {
  childId: string;
  fromClassId: string;
  toClassId: string | null; // null = leaving
  reRegistration: boolean;
  alreadyHasFees: boolean;
};

/**
 * What happens to each child (pure, tested). A child who already has this
 * year's fees was rolled over before (or enrolled this year), so a repeat
 * run never moves them again or marks them leaving: classes moved up in
 * the first run would otherwise be moved, or "leave", a second time.
 */
export function planChildren(
  children: ChildLite[],
  input: Pick<NewYearInput, "year" | "moves" | "reRegistrationCents">,
  classIds: Set<string>,
  alreadyHasFees: Set<string> = new Set()
): ChildPlan[] {
  const yearStart = Date.UTC(input.year, 0, 1);
  return children
    .filter((c) => !c.exitDate || c.exitDate.getTime() >= yearStart) // already left before this year: nothing
    .map((c) => {
      const done = alreadyHasFees.has(c.id);
      const move = done ? undefined : input.moves[c.categoryId];
      const leaving = move === LEAVING;
      const toClassId = leaving ? null : move && classIds.has(move) ? move : c.categoryId;
      const returning = c.enrollmentDate.getTime() < yearStart;
      return {
        childId: c.id,
        fromClassId: c.categoryId,
        toClassId,
        reRegistration: !leaving && returning && (input.reRegistrationCents ?? 0) > 0,
        alreadyHasFees: done,
      };
    });
}

async function enrolledChildren(organizationId: string) {
  return db.child.findMany({
    where: { organizationId, archived: false, deletedAt: null },
    select: { id: true, categoryId: true, enrollmentDate: true, exitDate: true, feeOverrideCents: true },
  });
}

export async function newYearOverview(organizationId: string, year: number) {
  const [classes, children, withFees, reReg] = await Promise.all([
    db.category.findMany({
      where: { organizationId, deletedAt: null, archived: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true, monthlyFeeCents: true },
    }),
    enrolledChildren(organizationId),
    db.financialPlanEntry.findMany({
      where: { organizationId, year, month: { not: null }, child: { archived: false, deletedAt: null } },
      distinct: ["childId"],
      select: { childId: true },
    }),
    db.paymentType.findFirst({
      where: { organizationId, isRecurring: false, active: true, name: { equals: RE_REGISTRATION_NAME, mode: "insensitive" } },
      select: { defaultAmountCents: true },
    }),
  ]);
  const yearStart = Date.UTC(year, 0, 1);
  const current = children.filter((c) => !c.exitDate || c.exitDate.getTime() >= yearStart);
  const hasFees = new Set(withFees.map((w) => w.childId));
  return {
    year,
    classes: classes.map((c) => ({
      ...c,
      children: current.filter((ch) => ch.categoryId === c.id).length,
      ownFee: current.filter((ch) => ch.categoryId === c.id && ch.feeOverrideCents != null).length,
    })),
    childrenEnrolled: current.length,
    childrenWithoutFees: current.filter((c) => !hasFees.has(c.id)).length,
    reRegistrationCents: reReg?.defaultAmountCents ?? null,
  };
}

async function reRegistrationType(tx: Prisma.TransactionClient, organizationId: string, cents: number) {
  const existing = await tx.paymentType.findFirst({
    where: { organizationId, isRecurring: false, name: { equals: RE_REGISTRATION_NAME, mode: "insensitive" } },
  });
  if (existing) {
    return tx.paymentType.update({ where: { id: existing.id }, data: { active: true, defaultAmountCents: cents } });
  }
  return tx.paymentType.create({
    data: { organizationId, name: RE_REGISTRATION_NAME, isRecurring: false, defaultAmountCents: cents },
  });
}

export async function runNewYear(organizationId: string, userId: string, input: NewYearInput) {
  const classes = await db.category.findMany({
    where: { organizationId, deletedAt: null, archived: false },
  });
  const classIds = new Set(classes.map((c) => c.id));
  for (const [from, to] of Object.entries(input.moves)) {
    if (!classIds.has(from) || (to !== LEAVING && !classIds.has(to))) throw new Error("Unknown class in moves.");
  }

  // 1. Class fees for the year.
  for (const [classId, cents] of Object.entries(input.classFees)) {
    if (!classIds.has(classId)) throw new Error("Unknown class in fees.");
    await db.category.update({ where: { id: classId }, data: { monthlyFeeCents: cents } });
  }
  const freshClasses = new Map(
    (await db.category.findMany({ where: { organizationId, id: { in: [...classIds] } } })).map((c) => [c.id, c])
  );

  const children = await enrolledChildren(organizationId);
  const withFees = await db.financialPlanEntry.findMany({
    where: { organizationId, year: input.year, month: { not: null }, childId: { in: children.map((c) => c.id) } },
    distinct: ["childId"],
    select: { childId: true },
  });
  const plans = planChildren(children, input, classIds, new Set(withFees.map((w) => w.childId)));
  const reRegType =
    (input.reRegistrationCents ?? 0) > 0
      ? await db.$transaction((tx) => reRegistrationType(tx, organizationId, input.reRegistrationCents!))
      : null;

  const summary = { feesCreatedFor: 0, moved: 0, leaving: 0, reRegistrationCharged: 0, failed: [] as string[] };
  const lastDay = new Date(Date.UTC(input.year - 1, 11, 31));

  // One child per transaction: a big school shouldn't hold one huge lock,
  // and a run that stops halfway can simply be run again.
  for (const p of plans) {
    try {
      await db.$transaction(async (tx) => {
        if (p.toClassId === null) {
          await tx.child.update({ where: { id: p.childId }, data: { exitDate: lastDay } });
          // A repeat run after fees were made: drop this year's unpaid ones.
          await cancelEntriesAfterExit(tx, organizationId, p.childId, lastDay, userId);
          summary.leaving++;
          return;
        }
        const child =
          p.toClassId !== p.fromClassId
            ? await tx.child.update({ where: { id: p.childId }, data: { categoryId: p.toClassId } })
            : await tx.child.findUniqueOrThrow({ where: { id: p.childId } });
        if (p.toClassId !== p.fromClassId) summary.moved++;

        if (!p.alreadyHasFees) {
          await generateAnnualPlanForChild(tx, organizationId, child, freshClasses.get(p.toClassId)!, input.year, userId, false);
          summary.feesCreatedFor++;
        }

        if (p.reRegistration && reRegType) {
          const already = await tx.financialPlanEntry.findFirst({
            where: { organizationId, childId: p.childId, paymentTypeId: reRegType.id, year: input.year },
          });
          if (!already) {
            await tx.financialPlanEntry.create({
              data: {
                organizationId,
                childId: p.childId,
                paymentTypeId: reRegType.id,
                year: input.year,
                month: null,
                description: `${RE_REGISTRATION_NAME} ${input.year}`,
                amountDueCents: input.reRegistrationCents!,
              },
            });
            summary.reRegistrationCharged++;
            await sweepCreditIntoOutstanding(tx, organizationId, p.childId, userId);
          }
        }
      });
    } catch (err) {
      console.error("[newYear] child failed", p.childId, err);
      summary.failed.push(p.childId);
    }
  }

  await logAudit({
    organizationId,
    userId,
    action: "newYear.run",
    entityType: "Organization",
    metadata: { year: input.year, ...summary, failed: summary.failed.length },
  });
  return summary;
}
