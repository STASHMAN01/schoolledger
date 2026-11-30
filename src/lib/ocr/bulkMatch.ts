// Bulk document upload (Dylan, 30 Nov 2026): one PDF with a whole class's
// birth certificates -> each page matched to a child in that class, then
// the certificate saved to that child and the blanks filled in.
//
// Pure rules, no AI:
//   - a page is matched to a child by name (surname and first name, allowing
//     a one-letter misread), plus the last 4 digits of an ID number already
//     on file; each child gets at most one page and weak matches are left
//     for staff to pick;
//   - only BLANK details are filled (or placeholders like "To be updated"):
//     nothing typed by staff is overwritten.
import type { ScannedPerson } from "@/lib/ocr/documentFields";
import { isGenericRelationship } from "@/lib/saId";

export type ClassChild = {
  id: string;
  firstName: string;
  lastName: string;
  /** Masked ID as the API returns it ("•••••••••3088"), or null. */
  childIdNumber: string | null;
};

function tokens(s: string): string[] {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((t) => t.length > 1);
}

/** Edit distance, capped: only "same or one letter off" matters here. */
function closeEnough(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  // One substitution, insertion or deletion.
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const anyClose = (as: string[], bs: string[]) => as.some((a) => bs.some((b) => closeEnough(a, b)));

/** How well a scanned child fits a child in the class (0 = not at all). */
export function matchScore(scanned: ScannedPerson, child: ClassChild): number {
  let score = 0;
  const sSur = tokens(scanned.lastName);
  const sFirst = tokens(scanned.firstName);
  const cSur = tokens(child.lastName);
  const cFirst = tokens(child.firstName);
  if (sSur.length && cSur.length && anyClose(sSur, cSur)) score += 2;
  if (sFirst.length && cFirst.length && anyClose(sFirst, cFirst)) score += 2;
  // The school may have typed the surname and first name the other way round.
  if (score === 0 && anyClose([...sSur, ...sFirst], [...cSur, ...cFirst])) score += 1;
  const last4 = child.childIdNumber?.replace(/[^\d]/g, "").slice(-4);
  if (last4 && last4.length === 4 && scanned.idNumber.endsWith(last4)) score += 3;
  return score;
}

/** Enough to match without asking: the surname and first name agree, or the ID's last 4 digits and a name. */
export const MIN_MATCH_SCORE = 4;

/**
 * Best child for each page (page index -> child id), each child used at most
 * once, strongest matches first. Pages with no confident match are left out.
 */
export function matchPages(pages: (ScannedPerson | null)[], children: ClassChild[]): Map<number, string> {
  const candidates: { page: number; childId: string; score: number }[] = [];
  pages.forEach((scanned, page) => {
    if (!scanned) return;
    for (const c of children) {
      const score = matchScore(scanned, c);
      if (score >= MIN_MATCH_SCORE) candidates.push({ page, childId: c.id, score });
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  const out = new Map<number, string>();
  const used = new Set<string>();
  for (const c of candidates) {
    if (out.has(c.page) || used.has(c.childId)) continue;
    out.set(c.page, c.childId);
    used.add(c.childId);
  }
  return out;
}

// ---------------------------------------------------------------------------
// What to fill in for one child.

export type ProfileGuardian = {
  id: string;
  relationship: string;
  firstName: string;
  lastName: string;
  /** Masked, or null when not on file. */
  idNumber: string | null;
};

export type ProfileForFill = {
  /** Masked, or null when not on file. */
  childIdNumber: string | null;
  guardians: ProfileGuardian[];
};

export type FillPlan = {
  childPatch: { childIdNumber?: string };
  guardianUpdates: { guardianId: string; patch: Record<string, string>; label: string }[];
  guardianCreates: { body: Record<string, string>; label: string }[];
  /** What the certificate didn't give us, in plain words. */
  missing: string[];
};

const PLACEHOLDER_NAMES = new Set(["", "to be updated", "tbc", "tba", "unknown", "n/a", "na", "-", "parent", "mother", "father"]);
const isPlaceholder = (s: string) => PLACEHOLDER_NAMES.has(s.trim().replace(/\s+/g, " ").toLowerCase());
/** "To be updated" typed as one name, or split over first name and surname. */
const placeholderName = (g: { firstName: string; lastName: string }) =>
  (isPlaceholder(g.firstName) && isPlaceholder(g.lastName)) || isPlaceholder(`${g.firstName} ${g.lastName}`);

export function planFill(found: ScannedPerson[], profile: ProfileForFill): FillPlan {
  const plan: FillPlan = { childPatch: {}, guardianUpdates: [], guardianCreates: [], missing: [] };

  const kid = found.find((p) => p.role === "child");
  if (kid?.idNumber) {
    if (!profile.childIdNumber) plan.childPatch.childIdNumber = kid.idNumber;
  } else if (!profile.childIdNumber) {
    plan.missing.push("child's ID number");
  }

  const taken = new Set<string>();
  for (const role of ["mother", "father"] as const) {
    const p = found.find((x) => x.role === role);
    const rel = role === "mother" ? "Mother" : "Father";
    if (!p || (!p.firstName && !p.lastName && !p.idNumber)) {
      plan.missing.push(`${role}'s details`);
      continue;
    }
    if (!p.idNumber) plan.missing.push(`${role}'s ID number`);
    if (!p.firstName || !p.lastName) plan.missing.push(`${role}'s full name`);

    const target =
      profile.guardians.find((g) => !taken.has(g.id) && g.relationship.trim().toLowerCase() === role) ??
      profile.guardians.find((g) => !taken.has(g.id) && isGenericRelationship(g.relationship));
    if (target) {
      taken.add(target.id);
      const patch: Record<string, string> = {};
      // Names: only replace a placeholder ("To be updated"), and only with a full name.
      if (p.firstName && p.lastName && placeholderName(target)) {
        patch.firstName = p.firstName;
        patch.lastName = p.lastName;
      } else {
        if (p.firstName && isPlaceholder(target.firstName)) patch.firstName = p.firstName;
        if (p.lastName && isPlaceholder(target.lastName)) patch.lastName = p.lastName;
      }
      if (p.idNumber && !target.idNumber) patch.idNumber = p.idNumber;
      if (isGenericRelationship(target.relationship)) patch.relationship = rel;
      if (Object.keys(patch).length > 0) plan.guardianUpdates.push({ guardianId: target.id, patch, label: role });
    } else if (p.firstName && p.lastName) {
      plan.guardianCreates.push({
        body: { relationship: rel, firstName: p.firstName, lastName: p.lastName, ...(p.idNumber ? { idNumber: p.idNumber } : {}) },
        label: role,
      });
    } else {
      // A guardian can't be added without a name.
      plan.missing.push(`${role}'s name (needed to add them)`);
    }
  }
  return plan;
}
