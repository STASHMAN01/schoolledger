// Who may see/record stationery for which class (docs/PLAN.md
// "Stationery"): teachers their own class only, everyone else with
// Centre access any class. Money (the fee amount) only with VIEW_MONEY.

import type { Role } from "@prisma/client";
import { db } from "@/lib/db";
import { StationeryError } from "@/lib/stationery";

export type Who = { role: Role; assignedCategoryId: string | null; permissions: string[] };

export function classFor(who: Who, requested: string | null | undefined): string {
  if (who.role === "TEACHER") {
    if (!who.assignedCategoryId) throw new StationeryError("You haven't been given a class yet.", 400);
    return who.assignedCategoryId;
  }
  if (!requested) throw new StationeryError("Choose a class.", 400);
  return requested;
}

export async function childFor(organizationId: string, childId: string, who: Who) {
  const child = await db.child.findFirst({
    where: { id: childId, organizationId, deletedAt: null },
    select: { id: true, firstName: true, lastName: true, categoryId: true, parentName: true, parentEmail: true },
  });
  if (!child || (who.role === "TEACHER" && child.categoryId !== who.assignedCategoryId)) {
    throw new StationeryError("Not found.", 404);
  }
  return child;
}

/** The list a child's stationery is recorded against for a year: the one they chose on, else their class's. */
export async function listForChild(organizationId: string, child: { id: string; categoryId: string }, year: number) {
  const choice = await db.stationeryChoice.findUnique({ where: { childId_year: { childId: child.id, year } } });
  if (choice) return db.stationeryList.findFirst({ where: { id: choice.listId, organizationId } });
  return db.stationeryList.findFirst({ where: { organizationId, categoryId: child.categoryId, year } });
}

export function parseYear(value: string | null | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 2020 && n <= 2100 ? n : fallback;
}
