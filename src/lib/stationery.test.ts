import { describe, expect, it } from "vitest";
import { feeStatus, itemProgress, missingLines, parseStationeryText } from "./stationery";

const items = [
  { id: "i1", name: "Glue stick", quantity: 2, notes: "Pritt 43g", removedAt: null },
  { id: "i2", name: "Crayons", quantity: 1, notes: null, removedAt: null },
  { id: "i3", name: "Old item", quantity: 1, notes: null, removedAt: new Date() },
];

describe("itemProgress", () => {
  it("adds up every drop-off per item and ignores removed items", () => {
    const p = itemProgress(items, [
      { itemId: "i1", quantity: 1 },
      { itemId: "i1", quantity: 1 },
      { itemId: "i3", quantity: 1 },
    ]);
    expect(p).toEqual([
      { itemId: "i1", name: "Glue stick", notes: "Pritt 43g", needed: 2, brought: 2, missing: 0 },
      { itemId: "i2", name: "Crayons", notes: null, needed: 1, brought: 0, missing: 1 },
    ]);
  });

  it("never shows a negative missing count when extra was brought", () => {
    expect(itemProgress(items, [{ itemId: "i2", quantity: 3 }])[1].missing).toBe(0);
  });

  it("lists what's still missing for the parent email", () => {
    expect(missingLines(itemProgress(items, [{ itemId: "i1", quantity: 1 }]))).toEqual(["1 x Glue stick (Pritt 43g)", "1 x Crayons"]);
  });
});

describe("feeStatus", () => {
  it("never needs amounts to say paid / part paid / not paid", () => {
    expect(feeStatus(null)).toBeNull();
    expect(feeStatus({ status: "PAID", amountDueCents: 85000, amountPaidCents: 85000 })).toBe("PAID");
    expect(feeStatus({ status: "PARTIALLY_PAID", amountDueCents: 85000, amountPaidCents: 10000 })).toBe("PART_PAID");
    expect(feeStatus({ status: "OUTSTANDING", amountDueCents: 85000, amountPaidCents: 0 })).toBe("NOT_PAID");
    expect(feeStatus({ status: "CANCELLED", amountDueCents: 85000, amountPaidCents: 0 })).toBe("CANCELLED");
  });
});

describe("parseStationeryText", () => {
  it("reads quantities, brands and bullets from a pasted list", () => {
    expect(
      parseStationeryText("Grade R list:\n- 2 x Glue stick (Pritt 43g)\nCrayons x 3\n1. A4 flip file\n\n• Scissors (blunt tip)\n12 HB pencils")
    ).toEqual([
      { name: "Glue stick", quantity: 2, notes: "Pritt 43g" },
      { name: "Crayons", quantity: 3, notes: null },
      { name: "A4 flip file", quantity: 1, notes: null },
      { name: "Scissors", quantity: 1, notes: "blunt tip" },
      { name: "HB pencils", quantity: 12, notes: null },
    ]);
  });
});
