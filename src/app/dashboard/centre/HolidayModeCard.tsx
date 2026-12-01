"use client";

// Holiday mode switch on the Centre home page (Dylan, 1 Dec 2026). Only an
// admin can switch it; everyone else sees a note while it's on. See
// src/lib/holidayMode.ts for what it silences.
import { useCallback, useEffect, useState } from "react";
import { useOrg } from "../OrgContext";
import { Button, Card, Input, Label } from "@/components/ui";
import { formatDateZA, todayLocal } from "@/lib/date";

type Holiday = { on: boolean; until: string | null };

export function HolidayModeCard() {
  const { organizationId, role } = useOrg();
  const isAdmin = role === "ADMIN";
  const [holiday, setHoliday] = useState<Holiday | null>(null);
  const [until, setUntil] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/organizations/${organizationId}/holiday-mode`).catch(() => null);
    const data = res?.ok ? await res.json().catch(() => null) : null;
    if (data?.holiday) setHoliday(data.holiday);
  }, [organizationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
    load();
  }, [load]);

  async function save(on: boolean) {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/organizations/${organizationId}/holiday-mode`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ on, until: on && until ? until : null }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setSaving(false);
    if (!res || !res.ok) {
      setError(data.error ?? "Holiday mode couldn't be changed. Please try again.");
      return;
    }
    setHoliday(data.holiday);
    setUntil("");
  }

  if (!holiday) return null;

  if (holiday.on) {
    return (
      <Card as="div" className="mb-6 flex flex-wrap items-center justify-between gap-3 border-brand/40 bg-brand/5 p-4">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-foreground">Holiday mode is on</p>
          <p className="text-muted-foreground">
            Routine alarms, chimes and daily alerts are off
            {holiday.until ? ` until the school reopens on ${formatDateZA(holiday.until)}` : " until it's switched off"}.
          </p>
          {error && <p className="mt-1 text-danger">{error}</p>}
        </div>
        {isAdmin && (
          <Button type="button" variant="secondary" onClick={() => save(false)} disabled={saving}>
            {saving ? "Switching off…" : "Switch off holiday mode"}
          </Button>
        )}
      </Card>
    );
  }

  if (!isAdmin) return null;

  // Tomorrow, so the reopening date can't be today or earlier.
  const tomorrow = (() => {
    const d = new Date(`${todayLocal()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  })();

  return (
    <details className="mb-6 rounded-xl border border-border bg-surface p-4 text-sm">
      <summary className="cursor-pointer font-medium text-foreground">Holiday mode — switch off the alarms while the school is closed</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-muted-foreground">
          Stops the routine alarms and chimes on the class tablets, pauses the tablets&apos; other alarms, and stops the
          daily alerts to teachers. Each tablet goes quiet the next time the Crechely app is opened or comes back to the
          screen.
        </p>
        <div className="max-w-xs">
          <Label htmlFor="holiday-until">School reopens on (optional)</Label>
          <Input id="holiday-until" type="date" min={tomorrow} value={until} onChange={(e) => setUntil(e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">
            The alarms come back on by themselves that morning. Leave empty to switch them back on yourself.
          </p>
        </div>
        {error && <p className="text-danger">{error}</p>}
        <div>
          <Button type="button" onClick={() => save(true)} disabled={saving}>
            {saving ? "Switching on…" : "Switch on holiday mode"}
          </Button>
        </div>
      </div>
    </details>
  );
}
