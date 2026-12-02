// Stationery (Dylan, 2 Dec 2026; docs/PLAN.md "Stationery"). Each year a
// child's parents either pay the class's stationery fee (a one-time
// charge on the child's account) or bring the items on the class list.
// Teachers (own class) and admins record the choice and every drop-off,
// with photos, so there's a dated record if a parent later disputes what
// they brought.

import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { sweepCreditIntoOutstanding } from "@/lib/billing/financialPlan";

export const STATIONERY_TYPE_NAME = "Stationery";

export * from "./stationeryCore";

// ------------------------------------------------------------ database parts

export class StationeryError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

async function stationeryPaymentType(organizationId: string, feeCents: number) {
  const existing = await db.paymentType.findFirst({
    where: { organizationId, isRecurring: false, name: { equals: STATIONERY_TYPE_NAME, mode: "insensitive" } },
  });
  if (existing) {
    if (!existing.active) return db.paymentType.update({ where: { id: existing.id }, data: { active: true } });
    return existing;
  }
  return db.paymentType.create({
    data: { organizationId, name: STATIONERY_TYPE_NAME, isRecurring: false, defaultAmountCents: feeCents },
  });
}

/**
 * Records a child's stationery choice for the list's year.
 * - FEE: adds a "Stationery <year>" one-time charge of the list's fee to
 *   the child's account (credit applied, as for any new charge).
 * - ITEMS: if they'd chosen the fee, cancels that charge, but only if
 *   nothing has been paid towards it (otherwise that's for Accounting).
 */
export async function setStationeryChoice(
  organizationId: string,
  userId: string,
  child: { id: string; firstName: string; lastName: string },
  list: { id: string; year: number; feeCents: number | null },
  option: "FEE" | "ITEMS"
) {
  const existing = await db.stationeryChoice.findUnique({
    where: { childId_year: { childId: child.id, year: list.year } },
    include: { planEntry: true },
  });
  if (existing?.option === option && existing.listId === list.id) return existing;

  if (option === "FEE") {
    if (!list.feeCents || list.feeCents <= 0) {
      throw new StationeryError("This class's list has no stationery fee set. An admin sets it on the list first.");
    }
    const type = await stationeryPaymentType(organizationId, list.feeCents);
    const choice = await db.$transaction(async (tx) => {
      const entry = await tx.financialPlanEntry.create({
        data: {
          organizationId,
          childId: child.id,
          paymentTypeId: type.id,
          year: list.year,
          month: null,
          description: `${STATIONERY_TYPE_NAME} ${list.year}`,
          amountDueCents: list.feeCents!,
        },
      });
      const saved = await tx.stationeryChoice.upsert({
        where: { childId_year: { childId: child.id, year: list.year } },
        create: { organizationId, childId: child.id, listId: list.id, year: list.year, option, planEntryId: entry.id, decidedByUserId: userId },
        update: { listId: list.id, option, planEntryId: entry.id, decidedByUserId: userId, decidedAt: new Date() },
      });
      await sweepCreditIntoOutstanding(tx, organizationId, child.id, userId);
      return saved;
    });
    await logAudit({
      organizationId,
      userId,
      action: "stationery.choseFee",
      entityType: "Child",
      entityId: child.id,
      metadata: { name: `${child.firstName} ${child.lastName}`, year: list.year, amountCents: list.feeCents },
    });
    return choice;
  }

  // ITEMS
  const entry = existing?.planEntry;
  if (entry && entry.status !== "CANCELLED" && entry.amountPaidCents > 0) {
    throw new StationeryError(
      "Something has already been paid towards this child's stationery fee, so it can't be switched to bringing items here. Sort the payment out in Accounting first."
    );
  }
  const choice = await db.$transaction(async (tx) => {
    if (entry && entry.status !== "CANCELLED") {
      await tx.financialPlanEntry.update({ where: { id: entry.id }, data: { status: "CANCELLED" } });
    }
    return tx.stationeryChoice.upsert({
      where: { childId_year: { childId: child.id, year: list.year } },
      create: { organizationId, childId: child.id, listId: list.id, year: list.year, option, decidedByUserId: userId },
      update: { listId: list.id, option, planEntryId: null, decidedByUserId: userId, decidedAt: new Date() },
    });
  });
  await logAudit({
    organizationId,
    userId,
    action: "stationery.choseItems",
    entityType: "Child",
    entityId: child.id,
    metadata: { name: `${child.firstName} ${child.lastName}`, year: list.year, feeCancelled: Boolean(entry && entry.status !== "CANCELLED") },
  });
  return choice;
}
