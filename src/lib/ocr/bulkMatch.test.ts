import { describe, expect, it } from "vitest";
import { matchPages, matchScore, planFill, type ClassChild } from "./bulkMatch";
import type { ScannedPerson } from "./documentFields";

// Made-up names and numbers only (POPIA).
const kid = (firstName: string, lastName: string, idNumber = ""): ScannedPerson => ({
  role: "child", firstName, lastName, idNumber, dateOfBirth: "", sex: "",
});
const children: ClassChild[] = [
  { id: "a", firstName: "Lerato", lastName: "Tester", childIdNumber: null },
  { id: "b", firstName: "Sipho", lastName: "Sample", childIdNumber: "•••••••••1234" },
  { id: "c", firstName: "Thandi", lastName: "Tester", childIdNumber: null },
];

describe("matchScore", () => {
  it("needs the surname and first name, allowing a one-letter misread", () => {
    expect(matchScore(kid("Lerato Grace", "Tester"), children[0])).toBe(4);
    expect(matchScore(kid("Lerat0", "Testor"), children[0])).toBe(4);
    expect(matchScore(kid("Lerato", "Mokoena"), children[0])).toBe(2);
  });
  it("counts the last 4 digits of an ID already on file", () => {
    expect(matchScore(kid("", "Sample", "2203140123081234"), children[1])).toBe(5);
  });
});

describe("matchPages", () => {
  it("gives each child one page and leaves unclear pages out", () => {
    const pages = [kid("Thandi", "Tester"), null, kid("Lerato", "Tester"), kid("Nobody", "Else"), kid("Lerato", "Tester")];
    const m = matchPages(pages, children);
    expect([...m.entries()].sort()).toEqual([
      [0, "c"],
      [2, "a"],
    ]);
  });
});

describe("planFill", () => {
  const mum: ScannedPerson = { role: "mother", firstName: "Jane", lastName: "Sample", idNumber: "9001010456089", dateOfBirth: "1990-01-01", sex: "FEMALE" };
  const dad: ScannedPerson = { role: "father", firstName: "John", lastName: "Tester", idNumber: "", dateOfBirth: "", sex: "" };

  it("fills a placeholder guardian and adds the missing parent", () => {
    const plan = planFill([kid("Lerato", "Tester", "2203140123089"), mum, dad], {
      childIdNumber: null,
      guardians: [{ id: "g1", relationship: "Parent", firstName: "To be", lastName: "updated", idNumber: null }],
    });
    expect(plan.childPatch).toEqual({ childIdNumber: "2203140123089" });
    expect(plan.guardianUpdates).toEqual([
      { guardianId: "g1", label: "mother", patch: { firstName: "Jane", lastName: "Sample", idNumber: "9001010456089", relationship: "Mother" } },
    ]);
    expect(plan.guardianCreates).toEqual([{ label: "father", body: { relationship: "Father", firstName: "John", lastName: "Tester" } }]);
    expect(plan.missing).toEqual(["father's ID number"]);
  });

  it("never overwrites what staff typed", () => {
    const plan = planFill([kid("Lerato", "Tester", "2203140123089"), mum], {
      childIdNumber: "•••••••••3089",
      guardians: [{ id: "g1", relationship: "Mother", firstName: "Janet", lastName: "Sample", idNumber: "•••••••••6089" }],
    });
    expect(plan.childPatch).toEqual({});
    expect(plan.guardianUpdates).toEqual([]);
    expect(plan.missing).toEqual(["father's details"]);
  });
});
