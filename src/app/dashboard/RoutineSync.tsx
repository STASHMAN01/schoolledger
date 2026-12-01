"use client";

// Inside the Android app, a teacher's tablet rings at every change in their
// class timetable. The app can't read the timetable itself, so this quietly
// hands it over whenever the dashboard opens (and again when the app comes
// back to the front). Does nothing in a normal browser.
//
// Holiday mode (lib/holidayMode.ts, Dylan 1 Dec 2026): while it's on, the
// routine alarms are cleared from the tablet and the tablet's own extra
// alarms are paused (remembering which were on); when it's off again the
// routine is handed back and exactly those alarms come back on.
import { useEffect } from "react";
import { useOrg } from "./OrgContext";
import { appGetAlarms, appRoutineEnabled, appSetAlarms, appSetRoutine, inApp } from "@/lib/appBridge";
import { pauseAlarms, restoreAlarms } from "@/lib/holidayMode";

type Item = { dayOfWeek: number; startTime: string; activity: string };

// Which of this tablet's own alarms were on before holiday mode paused them.
const PAUSED_KEY = "crechely.holidayPausedAlarms";
const RECHECK_MS = 10 * 60 * 1000;

function readPaused(): number[] | null {
  try {
    const v = localStorage.getItem(PAUSED_KEY);
    return v ? (JSON.parse(v) as number[]) : null;
  } catch {
    return null;
  }
}

function writePaused(ids: number[] | null) {
  try {
    if (ids) localStorage.setItem(PAUSED_KEY, JSON.stringify(ids));
    else localStorage.removeItem(PAUSED_KEY);
  } catch {
    // Storage unavailable: the alarms stay as they are.
  }
}

export function RoutineSync() {
  const { organizationId, role } = useOrg();

  useEffect(() => {
    if (!inApp()) return;
    let cancelled = false;

    async function sync() {
      try {
        const hRes = await fetch(`/api/organizations/${organizationId}/holiday-mode`);
        if (!hRes.ok || cancelled) return;
        const onHoliday = Boolean(((await hRes.json()) as { holiday?: { on?: boolean } }).holiday?.on);

        // The tablet's own alarms (any role).
        const paused = readPaused();
        if (onHoliday && !paused) {
          const { alarms, wereOn } = pauseAlarms(appGetAlarms());
          writePaused(wereOn);
          appSetAlarms(alarms);
        } else if (!onHoliday && paused) {
          appSetAlarms(restoreAlarms(appGetAlarms(), paused));
          writePaused(null);
        }

        // The class routine (teachers).
        if (role !== "TEACHER" || !appRoutineEnabled()) return;
        if (onHoliday) {
          appSetRoutine([]);
          return;
        }
        const res = await fetch(`/api/organizations/${organizationId}/schedule`);
        if (!res.ok) return;
        const data = (await res.json()) as { items?: Item[] };
        if (cancelled || !data.items) return;
        appSetRoutine(
          data.items.map((i) => {
            const [h, m] = i.startTime.split(":").map(Number);
            return { day: i.dayOfWeek, hour: h, minute: m, activity: i.activity };
          }),
        );
      } catch {
        // offline: the alarms already on the tablet keep working
      }
    }

    sync();
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    // A class tablet often stays open on one page all day, so check again
    // every 10 minutes too (holiday mode switched on/off, timetable edits).
    const timer = setInterval(sync, RECHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [organizationId, role]);

  return null;
}
