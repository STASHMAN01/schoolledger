import { describe, expect, it } from "vitest";
import { LEAVING, planChildren } from "./newYear";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const classes = new Set(["ducks", "owls", "gradeR"]);
const kids = [
  { id: "a", categoryId: "ducks", enrollmentDate: d("2025-01-10"), exitDate: null },
  { id: "b", categoryId: "owls", enrollmentDate: d("2026-03-01"), exitDate: null },
  { id: "c", categoryId: "gradeR", enrollmentDate: d("2024-01-10"), exitDate: null },
  { id: "d", categoryId: "ducks", enrollmentDate: d("2027-01-05"), exitDate: null }, // started this year
  { id: "e", categoryId: "owls", enrollmentDate: d("2025-01-10"), exitDate: d("2026-11-30") }, // left last year
];
const input = { year: 2027, moves: { ducks: "owls", owls: "gradeR", gradeR: LEAVING }, reRegistrationCents: 25000 };

describe("planChildren", () => {
  const plan = planChildren(kids, input, classes);
  const of = (id: string) => plan.find((p) => p.childId === id);

  it("moves each class up and marks the leaving class", () => {
    expect(of("a")).toMatchObject({ toClassId: "owls", reRegistration: true });
    expect(of("b")).toMatchObject({ toClassId: "gradeR", reRegistration: true });
    expect(of("c")).toMatchObject({ toClassId: null, reRegistration: false });
  });

  it("doesn't charge re-registration to children who started this year", () => {
    expect(of("d")).toMatchObject({ toClassId: "owls", reRegistration: false });
  });

  it("skips children who already left before the year", () => {
    expect(of("e")).toBeUndefined();
  });

  it("keeps children in their class when no move is given, and charges nothing extra without a fee", () => {
    const p = planChildren(kids, { year: 2027, moves: {}, reRegistrationCents: null }, classes);
    expect(p.find((x) => x.childId === "a")).toMatchObject({ toClassId: "ducks", reRegistration: false });
  });

  it("never moves or marks leaving a child who already has this year's fees (repeat run)", () => {
    const p = planChildren(kids, input, classes, new Set(["a", "b"]));
    // "a" was moved Ducks -> Owls in the first run and is now in Owls; Owls -> Grade R must not apply again.
    expect(p.find((x) => x.childId === "a")).toMatchObject({ toClassId: "ducks", alreadyHasFees: true });
    expect(p.find((x) => x.childId === "b")).toMatchObject({ toClassId: "owls", alreadyHasFees: true });
    expect(p.find((x) => x.childId === "c")).toMatchObject({ toClassId: null });
  });
});
