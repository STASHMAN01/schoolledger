// What the SA ID numbers already on a child's record say (lib/saId.ts),
// for the Centre profile: "fill in date of birth/gender from the ID",
// "mark this parent as the mother", or "the ID and the profile disagree".
// Worked out server-side because the page only ever gets masked IDs.
import { pickBillingGuardianId } from "@/lib/billingContact";
import { parseSaId, type SaIdGender, type SaIdInfo } from "@/lib/saId";

type GuardianRow = {
  id: string;
  firstName: string;
  lastName: string;
  idNumber: string | null;
  phone: string | null;
  email: string | null;
};

type ChildRow = {
  childIdNumber: string | null;
  parentIdNumber: string | null;
  parentName: string;
  parentPhone: string | null;
  parentEmail: string | null;
};

/**
 * Which guardian Child.parentIdNumber ("Parent's ID number" under Edit
 * details) belongs to: the fees & reminders guardian, or the only one.
 */
export function parentIdGuardianId(guardians: GuardianRow[], child: ChildRow): string | null {
  return pickBillingGuardianId(guardians, child) ?? (guardians.length === 1 ? guardians[0].id : null);
}

export type IdHints = {
  /** From the child's own ID number. */
  child: SaIdInfo | null;
  /** Guardian id -> sex on their ID (their own ID, else the "Parent's ID number"). */
  guardians: Record<string, SaIdGender>;
};

export function idHintsFor(child: ChildRow, guardians: GuardianRow[]): IdHints {
  const parentGuardian = parentIdGuardianId(guardians, child);
  const out: IdHints = { child: parseSaId(child.childIdNumber), guardians: {} };
  for (const g of guardians) {
    const info = parseSaId(g.idNumber) ?? (g.id === parentGuardian ? parseSaId(child.parentIdNumber) : null);
    if (info) out.guardians[g.id] = info.gender;
  }
  return out;
}
