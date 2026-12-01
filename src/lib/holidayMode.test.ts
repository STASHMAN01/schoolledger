import { describe, expect, it } from "vitest";
import { holidayActive, holidayState, notOnHolidayWhere } from "./holidayMode";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("holidayActive", () => {
  it("is off unless switched on", () => {
    expect(holidayActive({ holidayMode: false, holidayModeUntil: null }, "2026-12-10")).toBe(false);
    expect(holidayActive({ holidayMode: false, holidayModeUntil: d("2027-01-14") }, "2026-12-10")).toBe(false);
  });
  it("stays on with no reopening date", () => {
    expect(holidayActive({ holidayMode: true, holidayModeUntil: null }, "2027-03-01")).toBe(true);
  });
  it("switches itself off on the reopening day", () => {
    const org = { holidayMode: true, holidayModeUntil: d("2027-01-14") };
    expect(holidayActive(org, "2027-01-13")).toBe(true);
    expect(holidayActive(org, "2027-01-14")).toBe(false);
    expect(holidayState(org, "2027-01-13")).toEqual({ on: true, until: "2027-01-14" });
    expect(holidayState(org, "2027-01-20")).toEqual({ on: false, until: null });
  });
  it("cron filter lets through schools that aren't on holiday today", () => {
    expect(notOnHolidayWhere("2027-01-14")).toEqual({
      OR: [{ holidayMode: false }, { holidayModeUntil: { lte: d("2027-01-14") } }],
    });
  });
});

import { pauseAlarms, restoreAlarms } from "./holidayMode";

describe("pausing the tablet's own alarms", () => {
  it("switches them off and back to exactly how they were", () => {
    const alarms = [
      { id: 1, enabled: true, label: "Nap" },
      { id: 2, enabled: false, label: "Old" },
      { id: 3, enabled: true, label: "Home time" },
    ];
    const paused = pauseAlarms(alarms);
    expect(paused.alarms.every((a) => !a.enabled)).toBe(true);
    expect(paused.wereOn).toEqual([1, 3]);
    // An alarm added during the holiday stays as it was set.
    const later = [...paused.alarms, { id: 4, enabled: true, label: "New" }];
    expect(restoreAlarms(later, paused.wereOn).map((a) => a.enabled)).toEqual([true, false, true, true]);
  });
});
