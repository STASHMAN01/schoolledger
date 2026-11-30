import { describe, expect, it } from "vitest";
import {
  describeSaId,
  isGenericRelationship,
  parseSaId,
  relationshipConflictsWithId,
  relationshipFromId,
  saIdProblem,
} from "./saId";

// Made-up numbers only (POPIA): built here from a date, a sequence number
// and the Luhn check digit, never copied from a real person.
function makeId(yymmdd: string, seq: string, citizen = "0"): string {
  const first12 = `${yymmdd}${seq}${citizen}8`;
  for (let c = 0; c <= 9; c++) {
    const id = first12 + c;
    let sum = 0;
    for (let i = 0; i < 13; i++) {
      let d = Number(id[12 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    if (sum % 10 === 0) return id;
  }
  throw new Error("unreachable");
}

const today = new Date("2026-11-30T10:00:00Z");

describe("parseSaId", () => {
  it("reads a girl's birth date", () => {
    expect(parseSaId(makeId("220314", "0123"), today)).toEqual({ dateOfBirth: "2022-03-14", gender: "FEMALE" });
  });

  it("reads a boy (sequence 5000 and up)", () => {
    expect(parseSaId(makeId("230701", "5000"), today)?.gender).toBe("MALE");
    expect(parseSaId(makeId("230701", "4999"), today)?.gender).toBe("FEMALE");
  });

  it("puts a parent in the 1900s when 20xx would be in the future", () => {
    expect(parseSaId(makeId("880921", "5123"), today)?.dateOfBirth).toBe("1988-09-21");
    expect(parseSaId(makeId("261201", "5123"), today)?.dateOfBirth).toBe("1926-12-01");
    expect(parseSaId(makeId("261130", "5123"), today)?.dateOfBirth).toBe("2026-11-30");
  });

  it("allows spaces and accepts permanent residents and refugees", () => {
    const id = makeId("220314", "0123", "1");
    expect(parseSaId(`${id.slice(0, 6)} ${id.slice(6, 10)} ${id.slice(10)}`, today)).not.toBeNull();
    expect(parseSaId(makeId("220314", "0123", "2"), today)).not.toBeNull();
  });

  it("rejects a wrong check digit, bad dates and non-ID numbers", () => {
    const id = makeId("220314", "0123");
    const wrong = id.slice(0, 12) + ((Number(id[12]) + 1) % 10);
    expect(parseSaId(wrong, today)).toBeNull();
    expect(parseSaId(makeId("220231", "0123"), today)).toBeNull(); // 31 Feb
    expect(parseSaId(makeId("221301", "0123"), today)).toBeNull(); // month 13
    expect(parseSaId(makeId("220314", "0123", "5"), today)).toBeNull(); // bad citizenship digit
    expect(parseSaId("A1234567", today)).toBeNull();
    expect(parseSaId("", today)).toBeNull();
    expect(parseSaId(null, today)).toBeNull();
  });
});

describe("saIdProblem", () => {
  it("only complains about 13-digit numbers that fail the checks", () => {
    const id = makeId("220314", "0123");
    expect(saIdProblem(id)).toBeNull();
    expect(saIdProblem("BC-12345")).toBeNull();
    expect(saIdProblem(id.slice(0, 12) + ((Number(id[12]) + 1) % 10))).toMatch(/valid South African ID/);
  });
});

describe("relationships", () => {
  const mum = makeId("900101", "0456");
  const dad = makeId("880921", "5123");

  it("turns a generic relationship into Mother/Father", () => {
    expect(relationshipFromId("Parent", mum)).toBe("Mother");
    expect(relationshipFromId(" parent/guardian ", dad)).toBe("Father");
    expect(relationshipFromId("", dad)).toBe("Father");
  });

  it("never overrides a specific relationship or guesses without a valid ID", () => {
    expect(relationshipFromId("Grandmother", dad)).toBeNull();
    expect(relationshipFromId("Legal guardian", mum)).toBeNull();
    expect(relationshipFromId("Parent", "P1234567")).toBeNull();
    expect(isGenericRelationship("Aunt")).toBe(false);
  });

  it("spots a Mother with a male ID and the reverse", () => {
    expect(relationshipConflictsWithId("Mother", dad)).toBe(true);
    expect(relationshipConflictsWithId("father", mum)).toBe(true);
    expect(relationshipConflictsWithId("Mother", mum)).toBe(false);
    expect(relationshipConflictsWithId("Grandmother", dad)).toBe(false);
  });

  it("describes an ID in one line", () => {
    expect(describeSaId({ dateOfBirth: "2022-03-14", gender: "FEMALE" })).toBe("Born 14 Mar 2022 · female");
  });
});
