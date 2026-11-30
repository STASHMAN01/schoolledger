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
