// Turning text read off a photographed document into form fields, with
// plain rules -- no AI model (Dylan, 30 Nov 2026). Used by the OCR test
// page (/platform/ocr-test) to see how well this works on the photocopies
// schools actually have, before a real "Scan document" button is built.
//
// Three sources:
//   - the PDF417 barcode on the back of a smart ID card: fixed fields,
//     separated by "|" (surname|names|sex|nationality|ID number|...),
//   - any 13-digit SA ID number in the text, checked with lib/saId.ts so a
//     misread digit is caught instead of filled in,
//   - printed labels ("Surname", "Forenames", ...): the text after the label
//     on the same line, or on the next line.
import { parseSaId, type SaIdInfo } from "@/lib/saId";

export type SmartIdBarcode = {
  surname: string;
  names: string;
  sex: "MALE" | "FEMALE" | null;
  idNumber: string;
  dateOfBirth: string | null; // YYYY-MM-DD, from the ID number
};

/** The smart ID card's barcode text, or null if it isn't one. */
export function parseSmartIdBarcode(raw: string): SmartIdBarcode | null {
  const parts = raw.split("|").map((p) => p.trim());
  if (parts.length < 6) return null;
  const idNumber = parts[4].replace(/\s/g, "");
  const info = parseSaId(idNumber);
  if (!info) return null;
  const sex = parts[2].toUpperCase();
  return {
    surname: titleCase(parts[0]),
    names: titleCase(parts[1]),
    sex: sex === "F" ? "FEMALE" : sex === "M" ? "MALE" : null,
    idNumber,
    dateOfBirth: info.dateOfBirth,
  };
}

// Letters OCR often reads in place of digits inside a number.
const DIGIT_LOOKALIKES: Record<string, string> = { O: "0", o: "0", D: "0", I: "1", l: "1", i: "1", "|": "1", S: "5", s: "5", B: "8", Z: "2", z: "2", G: "6", g: "9", q: "9" };

export type FoundIdNumber = SaIdInfo & { idNumber: string; line: number };

/**
 * Every valid SA ID number in the text, in reading order, without repeats.
 * Spaces inside a number are allowed, and digit look-alike letters are
 * corrected only if the result passes the ID number's check digit.
 */
export function findSaIdNumbers(lines: string[]): FoundIdNumber[] {
  const out: FoundIdNumber[] = [];
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    // Runs of digits/look-alikes, allowing single spaces or dashes between.
    const runs = line.match(/[0-9OoDIli|SsBZzGgq](?:[ -]?[0-9OoDIli|SsBZzGgq]){12,}/g) ?? [];
    for (const run of runs) {
      const compact = run.replace(/[ -]/g, "");
      const digitCount = (compact.match(/\d/g) ?? []).length;
      if (digitCount < 8) continue; // a word, not a number (the check digit guards the rest)
      const fixed = compact.replace(/./g, (c) => DIGIT_LOOKALIKES[c] ?? c);
      for (let i = 0; i + 13 <= fixed.length; i++) {
        const candidate = fixed.slice(i, i + 13);
        const info = parseSaId(candidate);
        if (info && !seen.has(candidate)) {
          seen.add(candidate);
          out.push({ ...info, idNumber: candidate, line: index });
        }
      }
    }
  });
  return out;
}

export type LabelledField = "surname" | "forenames" | "dateOfBirth" | "sex" | "placeOfBirth";

// Printed labels on SA birth certificates and the green ID book (English
// and Afrikaans). Matched case-insensitively at the start of a line.
const LABELS: { field: LabelledField; pattern: RegExp }[] = [
  { field: "surname", pattern: /^(surname|van)\b[\s/:.-]*(van\b)?[\s:.-]*/i },
  { field: "forenames", pattern: /^(fore\s?names?|first\s?names?|names|given\s?names?|voorname)\b[\s/:.-]*(voorname\b)?[\s:.-]*/i },
  { field: "dateOfBirth", pattern: /^(date\s+of\s+birth|geboortedatum)\b[\s/:.-]*(geboortedatum\b)?[\s:.-]*/i },
  { field: "sex", pattern: /^(sex|gender|geslag)\b[\s/:.-]*(geslag\b)?[\s:.-]*/i },
  { field: "placeOfBirth", pattern: /^(place\s+of\s+birth|district\s+or\s+country\s+of\s+birth|geboorteplek)\b[\s/:.-]*[\s:.-]*/i },
];

/**
 * Values next to printed labels: the rest of the label's line, or else the
 * next line (when the value sits under the label). First match wins.
 */
export function labelledFields(lines: string[]): Partial<Record<LabelledField, string>> {
  const out: Partial<Record<LabelledField, string>> = {};
  const isLabel = (line: string) => LABELS.some((l) => l.pattern.test(line.trim()));
  lines.forEach((raw, i) => {
    const line = raw.trim();
    for (const { field, pattern } of LABELS) {
      if (out[field] || !pattern.test(line)) continue;
      let value = line.replace(pattern, "").trim();
      if (!value && i + 1 < lines.length && !isLabel(lines[i + 1])) value = lines[i + 1].trim();
      if (value) out[field] = field === "surname" || field === "forenames" ? titleCase(value) : value;
    }
  });
  return out;
}

/** "MOKOENA" / "mokoena" -> "Mokoena"; "VAN DER MERWE" -> "Van Der Merwe". */
export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());
}

// ---------------------------------------------------------------------------
// A whole document -> the people on it (the "Scan document" button).

export type ScannedPerson = {
  role: "child" | "mother" | "father" | "parent";
  firstName: string;
  lastName: string;
  idNumber: string;
  dateOfBirth: string; // YYYY-MM-DD or ""
  sex: "MALE" | "FEMALE" | "";
};

const MOTHER_HEADING = /\b(mother|moeder)\b/i;
const FATHER_HEADING = /\b(father|vader)\b/i;
// "Mother's surname", "Moeder se van" -> "surname" / "van", so the label rules apply.
const PARENT_PREFIX = /^\s*(particulars\s+of\s+(the\s+)?)?(mother|moeder|father|vader)('s|s|\s+se)?\s*[:/-]?\s*/i;

const ADULT_AGE_YEARS = 16;

function ageYears(dob: string, today: Date): number {
  const d = new Date(`${dob}T00:00:00Z`);
  return (today.getTime() - d.getTime()) / (365.25 * 24 * 3600 * 1000);
}

function sexFromText(value: string | undefined): "MALE" | "FEMALE" | "" {
  const v = (value ?? "").trim().toLowerCase();
  if (/^(f|female|vroulik)/.test(v)) return "FEMALE";
  if (/^(m|male|manlik)/.test(v)) return "MALE";
  return "";
}

/**
 * The child and parents on a scanned birth certificate, or the one person
 * on an ID document. Rules only:
 *   - lines after a "Mother"/"Father" heading belong to that parent;
 *     lines before any heading to the child (or the ID's owner);
 *   - inside each part: printed labels for names, and the SA ID number
 *     (which also gives date of birth and sex);
 *   - an ID number found outside its part is placed by itself: under 16
 *     is the child, an adult woman the mother, an adult man the father.
 * Anything not found is left "" -- never guessed.
 */
export function parseScannedDocument(lines: string[], barcode: string | null = null, today = new Date()): ScannedPerson[] {
  const smart = barcode ? parseSmartIdBarcode(barcode) : null;
  if (smart) {
    return [
      personFromId({
        firstName: smart.names,
        lastName: smart.surname,
        idNumber: smart.idNumber,
        dateOfBirth: smart.dateOfBirth ?? "",
        sex: smart.sex ?? "",
      }, today),
    ];
  }

  // Split into parts by heading.
  type Part = { role: "main" | "mother" | "father"; lines: string[] };
  const parts: Part[] = [{ role: "main", lines: [] }];
  for (const raw of lines) {
    const isMother = MOTHER_HEADING.test(raw);
    const isFather = FATHER_HEADING.test(raw);
    if (isMother !== isFather) {
      const role = isMother ? "mother" : "father";
      if (parts[parts.length - 1].role !== role) parts.push({ role, lines: [] });
      const rest = raw.replace(PARENT_PREFIX, "").trim();
      // A bare heading ("MOTHER / MOEDER") adds nothing; "Mother's surname X" keeps "surname X".
      if (rest && !MOTHER_HEADING.test(rest) && !FATHER_HEADING.test(rest)) parts[parts.length - 1].lines.push(rest);
      continue;
    }
    parts[parts.length - 1].lines.push(raw);
  }

  const people: ScannedPerson[] = [];
  const usedIds = new Set<string>();
  for (const part of parts) {
    const fields = labelledFields(part.lines);
    const ids = findSaIdNumbers(part.lines);
    // In the main part, prefer a child-aged ID (a certificate's main part
    // is the child); in a parent part, the first ID.
    const id =
      (part.role === "main" ? ids.find((i) => ageYears(i.dateOfBirth, today) < ADULT_AGE_YEARS) : undefined) ?? ids[0];
    if (!fields.surname && !fields.forenames && !id) continue;
    if (id) usedIds.add(id.idNumber);
    const person: ScannedPerson = {
      role: part.role === "main" ? "child" : part.role,
      firstName: fields.forenames ?? "",
      lastName: fields.surname ?? "",
      idNumber: id?.idNumber ?? "",
      dateOfBirth: id?.dateOfBirth ?? "",
      sex: id?.gender ?? sexFromText(fields.sex),
    };
    if (part.role === "main") {
      // An ID document's owner is an adult: a parent, not the child.
      if (id && ageYears(id.dateOfBirth, today) >= ADULT_AGE_YEARS) person.role = roleForAdult(id.gender);
    }
    people.push(person);
  }

  // ID numbers not placed yet (e.g. a certificate without clear headings).
  for (const id of findSaIdNumbers(lines)) {
    if (usedIds.has(id.idNumber)) continue;
    const adult = ageYears(id.dateOfBirth, today) >= ADULT_AGE_YEARS;
    const role = adult ? roleForAdult(id.gender) : "child";
    const existing = people.find((p) => p.role === role && !p.idNumber);
    if (existing) {
      existing.idNumber = id.idNumber;
      existing.dateOfBirth = id.dateOfBirth;
      existing.sex = id.gender;
    } else if (!people.some((p) => p.role === role)) {
      people.push({ role, firstName: "", lastName: "", idNumber: id.idNumber, dateOfBirth: id.dateOfBirth, sex: id.gender });
    }
    usedIds.add(id.idNumber);
  }

  const order = { child: 0, mother: 1, father: 2, parent: 3 };
  return people.sort((a, b) => order[a.role] - order[b.role]);
}

function roleForAdult(gender: "MALE" | "FEMALE"): "mother" | "father" {
  return gender === "FEMALE" ? "mother" : "father";
}

function personFromId(
  p: Omit<ScannedPerson, "role">,
  today: Date
): ScannedPerson {
  const adult = p.dateOfBirth ? ageYears(p.dateOfBirth, today) >= ADULT_AGE_YEARS : true;
  const role = !adult ? "child" : p.sex ? roleForAdult(p.sex) : "parent";
  return { role, ...p };
}
