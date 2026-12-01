// Holiday mode (Dylan, 1 Dec 2026): "disable all the alarms so they aren't
// ringing every day when there are no kids". An admin switches it on for the
// whole school; optionally with the date the school reopens, from which day
// it's off by itself (so nobody has to remember to switch the alarms back).
//
// While it's on:
//   - class tablets don't chime the routine (RoutineSounds) and the Android
//     app's routine alarms are cleared, its own extra alarms paused
//     (RoutineSync) -- each tablet picks this up when the app is opened or
//     comes back to the front;
//   - the daily alert pushes to teachers are skipped (cron routes).
import { saDateParts } from "@/lib/autoReminders";

export type HolidayState = { on: boolean; until: string | null }; // until: YYYY-MM-DD reopening day

/** Is holiday mode in force on this South African calendar day (YYYY-MM-DD)? */
export function holidayActive(
  org: { holidayMode: boolean; holidayModeUntil: Date | null },
  todayIso: string = saDateParts(new Date()).isoDate
): boolean {
  if (!org.holidayMode) return false;
  if (!org.holidayModeUntil) return true;
  return todayIso < org.holidayModeUntil.toISOString().slice(0, 10);
}

export function holidayState(org: { holidayMode: boolean; holidayModeUntil: Date | null }, todayIso?: string): HolidayState {
  const on = holidayActive(org, todayIso);
  return { on, until: on && org.holidayModeUntil ? org.holidayModeUntil.toISOString().slice(0, 10) : null };
}

/** Prisma filter for schools NOT in holiday mode today (for the alert crons). */
export function notOnHolidayWhere(todayIso: string = saDateParts(new Date()).isoDate) {
  return {
    OR: [{ holidayMode: false }, { holidayModeUntil: { lte: new Date(todayIso) } }],
  };
}

// The Android app's own extra alarms (Alarms page) live on the tablet. In
// holiday mode they're switched off, remembering which were on, and exactly
// those are switched back on afterwards.
type AlarmLike = { id: number; enabled: boolean };

export function pauseAlarms<T extends AlarmLike>(alarms: T[]): { alarms: T[]; wereOn: number[] } {
  return { alarms: alarms.map((a) => ({ ...a, enabled: false })), wereOn: alarms.filter((a) => a.enabled).map((a) => a.id) };
}

export function restoreAlarms<T extends AlarmLike>(alarms: T[], wereOn: number[]): T[] {
  const on = new Set(wereOn);
  return alarms.map((a) => (on.has(a.id) ? { ...a, enabled: true } : a));
}
