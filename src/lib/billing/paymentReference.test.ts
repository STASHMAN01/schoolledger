import { describe, expect, it } from "vitest";
import { isGenericReference, normaliseReference, referenceWords, scoreMatch, suggestedReferenceBase, type MatchableChild } from "./paymentReference";

// Made-up names only (POPIA: no real children's data in tests).
const child = (over: Partial<MatchableChild> = {}): MatchableChild => ({
  id: "c1",
  firstName: "Testa",
  lastName: "Mokoena",
  parentName: "Lerato Mokoena",
  paymentReference: "MOKOE482",
  remembered: [],
  guardianNames: [{ firstName: "Sipho", lastName: "Mokoena" }],
  ...over,
});

describe("normalising", () => {
  it("strips spaces, punctuation and accents", () => {
    expect(normaliseReference(" Mokoe-482 ")).toBe("MOKOE482");
    expect(normaliseReference("Zoë")).toBe("ZOE");
    expect(referenceWords("T. Mokoena-Dlamini fees 03")).toEqual(["MOKOENA", "DLAMINI", "FEES"]);
  });

  it("builds the suggested reference from the surname", () => {
    expect(suggestedReferenceBase("Mokoena")).toBe("MOKOE");
    expect(suggestedReferenceBase("van der Berg")).toBe("VANDE");
    expect(suggestedReferenceBase("O")).toBe("CHILD");
  });
});

describe("scoreMatch", () => {
  it("is strong when the suggested reference is used, even with extra text", () => {
    expect(scoreMatch(child(), "mokoe 482 nov")?.strength).toBe("strong");
  });

  it("is strong for a remembered reference, exact only", () => {
    expect(scoreMatch(child({ remembered: ["TMFEES"] }), "TM FEES")?.strength).toBe("strong");
    expect(scoreMatch(child({ remembered: ["TMFEES"] }), "TM FEES DEC")).toBeNull();
  });

  it("knows a generic reference can't identify a child", () => {
    expect(isGenericReference("Nov fees 2026")).toBe(true);
    expect(isGenericReference("EXTRA")).toBe(true);
    expect(isGenericReference("TM FEES")).toBe(false);
  });

  it("is good for the child's full name in any order", () => {
    expect(scoreMatch(child(), "Mokoena Testa")?.strength).toBe("good");
  });

  it("is good for a parent's full name, from the reference or the payer name", () => {
    expect(scoreMatch(child(), "school fees", "SIPHO MOKOENA")?.strength).toBe("good");
    expect(scoreMatch(child(), "L Mokoena")?.strength).toBe("weak"); // initial only: not a full name
  });

  it("is weak for a surname alone", () => {
    expect(scoreMatch(child(), "MOKOENA")).toEqual({ strength: "weak", reasons: ["surname only"] });
  });

  it("doesn't match unrelated references", () => {
    expect(scoreMatch(child(), "NOVEMBER FEES")).toBeNull();
    expect(scoreMatch(child(), "482")).toBeNull();
  });
});
