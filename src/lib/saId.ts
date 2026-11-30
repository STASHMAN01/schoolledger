// Reading a South African ID number (Dylan, 30 Nov 2026: "the system
// should already know it's a boy or a girl and the birth date, and that a
// parent is the mother or the father, from the ID number").
//
// Format: YYMMDD SSSS C A Z (13 digits)
//   YYMMDD  date of birth
//   SSSS    0000-4999 female, 5000-9999 male (sex as registered on the ID)
//   C       0 SA citizen, 1 permanent resident, 2 refugee
//   A       historically 8 or 9, not used
//   Z       Luhn check digit over the first 12
//
// Anything that isn't a valid SA ID (a birth certificate number, a
// passport, a typo) simply returns null: ID fields stay free text, this
// only ever FILLS IN blanks and SUGGESTS -- staff can always overrule it.
// Nothing here is logged or stored beyond the fields it fills.

export type SaIdGender = "MALE" | "FEMALE";

export type SaIdInfo = {
  /** YYYY-MM-DD */
  dateOfBirth: string;
  gender: SaIdGender;
};

function digitsOnly(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The parts of a valid SA ID number, or null if it isn't one. */
export function parseSaId(raw: string | null | undefined, today: Date = new Date()): SaIdInfo | null {
  if (!raw) return null;
  const id = digitsOnly(raw);
  if (!/^\d{13}$/.test(id)) return null;
  if (!["0", "1", "2"].includes(id[10])) return null;
  if (!luhnValid(id)) return null;

  const yy = Number(id.slice(0, 2));
  const mm = Number(id.slice(2, 4));
  const dd = Number(id.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;

  // Two-digit year: the latest century that isn't in the future.
  const todayStr = today.toISOString().slice(0, 10);
  let year = 2000 + yy;
  if (`${year}-${pad(mm)}-${pad(dd)}` > todayStr) year -= 100;
  const date = new Date(Date.UTC(year, mm - 1, dd));
  if (date.getUTCMonth() !== mm - 1 || date.getUTCDate() !== dd) return null; // e.g. 31 Feb

  return {
    dateOfBirth: `${year}-${pad(mm)}-${pad(dd)}`,
    gender: Number(id.slice(6, 10)) >= 5000 ? "MALE" : "FEMALE",
  };
}

/**
 * A short warning when someone has clearly TRIED to type an SA ID number
 * (13 digits) but it doesn't check out -- usually a typo. Null when it's
 * valid, or when it's something else entirely (birth certificate,
 * passport), which is allowed.
 */
export function saIdProblem(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const id = digitsOnly(raw);
  if (!/^\d{13}$/.test(id)) return null;
  return parseSaId(id)
    ? null
    : "This doesn't look like a valid South African ID number — please check the digits.";
}

export function relationshipForGender(gender: SaIdGender): "Mother" | "Father" {
  return gender === "FEMALE" ? "Mother" : "Father";
}

// Relationships that say nothing about which parent it is, so it's safe to
// replace them with Mother/Father. Anything more specific ("Grandmother",
// "Legal guardian", "Aunt", ...) is never touched.
const GENERIC = new Set(["", "parent", "guardian", "parent/guardian", "parent / guardian", "parent or guardian"]);

export function isGenericRelationship(relationship: string | null | undefined): boolean {
  return GENERIC.has((relationship ?? "").trim().toLowerCase());
}

/**
 * "Mother"/"Father" when the relationship on file is generic and the ID
 * number is a valid SA ID; otherwise null (leave it alone).
 */
export function relationshipFromId(
  relationship: string | null | undefined,
  idNumber: string | null | undefined
): "Mother" | "Father" | null {
  if (!isGenericRelationship(relationship)) return null;
  const info = parseSaId(idNumber);
  return info ? relationshipForGender(info.gender) : null;
}

/** True when the relationship says one sex and the ID number the other. */
export function relationshipConflictsWithId(
  relationship: string | null | undefined,
  idNumber: string | null | undefined
): boolean {
  const info = parseSaId(idNumber);
  return info ? relationshipConflictsWithGender(relationship, info.gender) : false;
}

export function relationshipConflictsWithGender(relationship: string | null | undefined, gender: SaIdGender): boolean {
  const rel = (relationship ?? "").trim().toLowerCase();
  if (rel === "mother") return gender === "MALE";
  if (rel === "father") return gender === "FEMALE";
  return false;
}

/** "Born 14 Mar 2022 · female" -- a one-line summary for hints under ID fields. */
export function describeSaId(info: SaIdInfo): string {
  const d = new Date(`${info.dateOfBirth}T00:00:00Z`);
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `Born ${date} · ${info.gender === "FEMALE" ? "female" : "male"}`;
}
