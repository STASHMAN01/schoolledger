// Payment references (Dylan, 1 Dec 2026: "parents don't always use the
// same reference, so it should be flexible").
//
// - Each child gets a short SUGGESTED reference (e.g. "ALPHA482"), printed
//   on statements. It's only a suggestion: matching never depends on it.
// - A payment is matched on any of: the suggested reference, a reference
//   remembered for that child (ChildPaymentReference), or the child's /
//   billing contact's / guardians' names appearing in the bank reference.
// - When a payment is confirmed for a child with a new reference, that
//   reference is remembered, so it matches by itself next time.
// - One clear match -> record; several or none -> ask. Never guess.

import { randomInt } from "node:crypto";
import { db } from "@/lib/db";

/** Upper case, letters and digits only: "Alpha Oct-26 " -> "ALPHAOCT26". */
export function normaliseReference(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** Words of 3+ letters, normalised, e.g. "J SMITH-NKOSI fees" -> ["SMITH", "NKOSI", "FEES"]. */
export function referenceWords(value: string): string[] {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w.length >= 3);
}

export function suggestedReferenceBase(lastName: string): string {
  const letters = normaliseReference(lastName).replace(/[0-9]/g, "").slice(0, 5);
  return letters.length >= 2 ? letters : "CHILD";
}

/** Gives each of these children a suggested reference if they don't have one yet. */
export async function ensurePaymentReferences(organizationId: string, childIds: string[]): Promise<void> {
  if (childIds.length === 0) return;
  const missing = await db.child.findMany({
    where: { organizationId, id: { in: childIds }, paymentReference: null },
    select: { id: true, lastName: true },
  });
  for (const child of missing) {
    const base = suggestedReferenceBase(child.lastName);
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = `${base}${randomInt(100, 1000)}`;
      try {
        // updateMany so a reference someone else just set is left alone.
        await db.child.updateMany({
          where: { id: child.id, organizationId, paymentReference: null },
          data: { paymentReference: candidate },
        });
        break;
      } catch (err) {
        // Unique per school: another child already has it. Try another number.
        if ((err as { code?: string }).code !== "P2002") throw err;
      }
    }
  }
}

export type MatchableChild = {
  id: string;
  firstName: string;
  lastName: string;
  parentName: string;
  paymentReference: string | null;
  remembered: string[]; // normalised
  guardianNames: { firstName: string; lastName: string }[];
};

export type MatchStrength = "strong" | "good" | "weak";

/**
 * How well a bank reference (and optional payer name from the bank
 * notification) points at this child, with the reasons. Null = no match.
 *   strong: the suggested or a remembered reference is in it
 *   good:   child's first name AND surname, or a parent's full name
 *   weak:   a surname alone (could be a sibling or another family)
 */
export function scoreMatch(
  child: MatchableChild,
  reference: string,
  payerName = ""
): { strength: MatchStrength; reasons: string[] } | null {
  const refNorm = normaliseReference(reference);
  const reasons: string[] = [];
  let strength: MatchStrength | null = null;
  const raise = (s: MatchStrength) => {
    const rank = { weak: 1, good: 2, strong: 3 };
    if (!strength || rank[s] > rank[strength]) strength = s;
  };

  if (child.paymentReference && refNorm.includes(normaliseReference(child.paymentReference))) {
    reasons.push(`uses the suggested reference ${child.paymentReference}`);
    raise("strong");
  }
  // Exact only: a remembered "TMFEES" must not match "TMFEESDEC" for a
  // different family by accident.
  const remembered = child.remembered.find((r) => r.length >= 3 && refNorm === r);
  if (remembered) {
    reasons.push("same reference as an earlier payment for this child");
    raise("strong");
  }

  const words = new Set([...referenceWords(reference), ...referenceWords(payerName)]);
  const has = (name: string) => {
    const parts = referenceWords(name);
    return parts.length > 0 && parts.every((p) => words.has(p));
  };
  const childFirst = has(child.firstName);
  const childLast = has(child.lastName);
  if (childFirst && childLast) {
    reasons.push("child's name");
    raise("good");
  }
  const parents = [child.parentName, ...child.guardianNames.map((g) => `${g.firstName} ${g.lastName}`)];
  const parentHit = parents.find((n) => referenceWords(n).length >= 2 && has(n));
  if (parentHit) {
    reasons.push(`parent's name (${parentHit})`);
    raise("good");
  }
  if (!strength && childLast) {
    reasons.push("surname only");
    raise("weak");
  }
  if (!strength && childFirst && referenceWords(child.firstName)[0]?.length >= 4) {
    reasons.push("first name only");
    raise("weak");
  }
  return strength ? { strength, reasons } : null;
}

/**
 * Children this payment could be for, best first. `clear` is the one child
 * to record against without asking: the only strong match, or else the
 * only good match when nothing is strong.
 */
export async function matchPayment(organizationId: string, reference: string, payerName?: string) {
  const children = await db.child.findMany({
    where: { organizationId, deletedAt: null, archived: false },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      parentName: true,
      paymentReference: true,
      category: { select: { name: true } },
      guardians: { select: { firstName: true, lastName: true } },
      rememberedPaymentReferences: { select: { reference: true } },
    },
  });
  const rank = { strong: 3, good: 2, weak: 1 } as const;
  const candidates = children
    .map((c) => {
      const score = scoreMatch(
        {
          id: c.id,
          firstName: c.firstName,
          lastName: c.lastName,
          parentName: c.parentName,
          paymentReference: c.paymentReference,
          remembered: c.rememberedPaymentReferences.map((r) => r.reference),
          guardianNames: c.guardians,
        },
        reference,
        payerName
      );
      return score ? { child: c, ...score } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => rank[b.strength] - rank[a.strength]);

  const strong = candidates.filter((c) => c.strength === "strong");
  const good = candidates.filter((c) => c.strength === "good");
  const clear = strong.length === 1 ? strong[0] : strong.length === 0 && good.length === 1 ? good[0] : null;
  return { candidates: candidates.slice(0, 10), clear };
}

// References that say nothing about who paid; never remembered, or every
// later "FEES" payment would match one child.
const GENERIC_WORDS = new Set([
  "FEE", "FEES", "SCHOOL", "SCHOOLFEES", "CRECHE", "CRECHEFEES", "TUITION", "PAYMENT", "PAY", "EFT",
  "DEPOSIT", "TRANSFER", "MONTHLY", "EXTRA", "AFTERCARE", "REGISTRATION", "UNIFORM", "TRIP", "CHILD",
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "SEPT", "OCT", "NOV", "DEC",
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
]);

/** True if a reference only holds generic words/digits (e.g. "Nov fees 2026"), so it can't identify a child. */
export function isGenericReference(reference: string): boolean {
  const words = reference
    .normalize("NFKD")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter(Boolean);
  return words.every((w) => GENERIC_WORDS.has(w));
}

/** Remembers a reference a parent used, for this child (no-op if already known, too short or generic). */
export async function rememberReference(
  organizationId: string,
  childId: string,
  reference: string,
  userId: string
): Promise<boolean> {
  const norm = normaliseReference(reference);
  if (norm.length < 3 || isGenericReference(reference)) return false;
  const child = await db.child.findFirst({
    where: { id: childId, organizationId },
    select: { paymentReference: true },
  });
  if (child?.paymentReference && normaliseReference(child.paymentReference) === norm) return false;
  const existing = await db.childPaymentReference.findUnique({
    where: { childId_reference: { childId, reference: norm } },
  });
  if (existing) return false;
  await db.childPaymentReference.create({
    data: { organizationId, childId, reference: norm, addedByUserId: userId },
  });
  return true;
}
