"use client";

import { useCallback, useEffect, useState } from "react";
import { useOrg } from "../../OrgContext";
import { Badge, Button, Input, Label } from "@/components/ui";
import { PhotoAttachments } from "@/components/PhotoAttachments";
import { FEE_STATUS_LABEL, type FeeStatus, type ItemProgress } from "@/lib/stationeryCore";
import { formatCents } from "@/lib/formatMoney";

type Detail = {
  year: number;
  child: { id: string; name: string };
  list: { id: string; hasFee: boolean; feeCents?: number | null } | null;
  choice: {
    option: "FEE" | "ITEMS";
    decidedBy: string;
    decidedAt: string;
    feeStatus: FeeStatus | null;
    feeDueCents?: number;
    feePaidCents?: number;
  } | null;
  items: ItemProgress[];
  deliveries: {
    id: string;
    date: string;
    note: string | null;
    recordedBy: string;
    recordedAt: string;
    lines: { item: string; quantity: number; note: string | null }[];
    photos: { id: string; contentType: string; caption: string | null }[];
  }[];
};

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });

export function ChildStationery({ childId, year, onChanged }: { childId: string; year: number; onChanged: () => void }) {
  const { organizationId, role, currencyCode } = useOrg();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [ticks, setTicks] = useState<Record<string, { on: boolean; qty: string; note: string }>>({});
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");
  const [justAdded, setJustAdded] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/organizations/${organizationId}/stationery/children/${childId}?year=${year}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error ?? "Couldn't load this child.");
    else setD(data);
  }, [organizationId, childId, year]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
    load();
  }, [load]);

  async function choose(option: "FEE" | "ITEMS") {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/organizations/${organizationId}/stationery/children/${childId}/choice`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, option }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(data.error ?? "That didn't save.");
    await load();
    onChanged();
  }

  function startRecording() {
    if (!d) return;
    setTicks(Object.fromEntries(d.items.map((i) => [i.itemId, { on: false, qty: String(Math.max(1, i.missing)), note: "" }])));
    setDate(today());
    setNote("");
    setRecording(true);
  }

  async function saveDropOff() {
    const lines = Object.entries(ticks)
      .filter(([, t]) => t.on)
      .map(([itemId, t]) => ({ itemId, quantity: Math.max(1, Math.min(100, Number(t.qty) || 1)), note: t.note.trim() || null }));
    if (lines.length === 0) {
      setError("Tick at least one item that was brought.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/organizations/${organizationId}/stationery/children/${childId}/deliveries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, date, note: note.trim() || null, lines }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "That didn't save.");
      return;
    }
    setRecording(false);
    setJustAdded(data.deliveryId);
    await load();
    onChanged();
  }

  async function deleteDropOff(id: string) {
    if (!confirm("Delete this drop-off and its photos? Only do this if it was recorded by mistake.")) return;
    setBusy(true);
    await fetch(`/api/organizations/${organizationId}/stationery/deliveries/${id}`, { method: "DELETE" });
    setBusy(false);
    await load();
    onChanged();
  }

  if (!d) return <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>;
  if (!d.list) return <p className="text-sm text-muted-foreground">There&apos;s no {year} list for this child&apos;s class yet.</p>;

  const option = d.choice?.option ?? null;
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div>
        <p className="font-medium text-foreground">Fee or items?</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" variant={option === "FEE" ? "primary" : "secondary"} disabled={busy || !d.list.hasFee} onClick={() => choose("FEE")}>
            Paying the fee{d.list.feeCents ? ` (${formatCents(d.list.feeCents, currencyCode)})` : ""}
          </Button>
          <Button size="sm" variant={option === "ITEMS" ? "primary" : "secondary"} disabled={busy} onClick={() => choose("ITEMS")}>
            Bringing the items
          </Button>
          {d.choice?.feeStatus && (
            <Badge variant={d.choice.feeStatus === "PAID" ? "success" : "accent"}>
              {FEE_STATUS_LABEL[d.choice.feeStatus]}
              {d.choice.feeDueCents != null && d.choice.feeStatus !== "PAID" && d.choice.feePaidCents
                ? ` (${formatCents(d.choice.feePaidCents, currencyCode)} of ${formatCents(d.choice.feeDueCents, currencyCode)})`
                : ""}
            </Badge>
          )}
        </div>
        {!d.list.hasFee && <p className="mt-1 text-xs text-muted-foreground">No stationery fee is set on this list yet.</p>}
        {d.choice && (
          <p className="mt-1 text-xs text-muted-foreground">
            Recorded by {d.choice.decidedBy} on {new Date(d.choice.decidedAt).toLocaleDateString("en-ZA")}.
            {option === "FEE" && " The fee is on the child's account; payments are recorded in Accounting."}
          </p>
        )}
      </div>

      <div>
        <p className="font-medium text-foreground">Items</p>
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-surface">
          {d.items.map((i) => (
            <li key={i.itemId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="text-foreground">
                {i.name}
                {i.notes && <span className="text-muted-foreground"> · {i.notes}</span>}
              </span>
              <span className={i.missing === 0 ? "text-foreground" : "text-danger"}>
                {i.brought}/{i.needed} {i.missing === 0 ? "✓" : `(${i.missing} missing)`}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {!recording ? (
        <div>
          <Button size="sm" onClick={startRecording} disabled={d.items.length === 0}>
            Record items brought in
          </Button>
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-surface p-3">
          <p className="font-medium text-foreground">What did they bring?</p>
          <ul className="mt-2 flex flex-col gap-2">
            {d.items.map((i) => {
              const t = ticks[i.itemId];
              return (
                <li key={i.itemId} className="grid grid-cols-[1fr_4.5rem] items-center gap-2 sm:grid-cols-[1fr_4.5rem_12rem]">
                  <label className="flex items-center gap-2 text-foreground">
                    <input type="checkbox" checked={t?.on ?? false} onChange={(e) => setTicks({ ...ticks, [i.itemId]: { ...t, on: e.target.checked } })} />
                    {i.name}
                    {i.missing === 0 && <span className="text-xs text-muted-foreground">(already complete)</span>}
                  </label>
                  <Input aria-label={`How many ${i.name}`} inputMode="numeric" value={t?.qty ?? "1"} onChange={(e) => setTicks({ ...ticks, [i.itemId]: { ...t, qty: e.target.value, on: true } })} />
                  <Input aria-label={`Brand of ${i.name}`} placeholder="Brand (optional)" value={t?.note ?? ""} onChange={(e) => setTicks({ ...ticks, [i.itemId]: { ...t, note: e.target.value } })} className="col-span-2 sm:col-span-1" />
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor={`date-${childId}`}>Date brought</Label>
              <Input id={`date-${childId}`} type="date" className="mt-1" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="min-w-48 flex-1">
              <Label htmlFor={`note-${childId}`}>Note (optional)</Label>
              <Input id={`note-${childId}`} className="mt-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. brought by dad" />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" disabled={busy} onClick={saveDropOff}>
              {busy ? "Saving…" : "Save, then add photos"}
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRecording(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {error && <p className="text-danger">{error}</p>}

      {d.deliveries.length > 0 && (
        <div>
          <p className="font-medium text-foreground">Drop-offs</p>
          <ul className="mt-2 flex flex-col gap-3">
            {d.deliveries.map((dl) => (
              <li key={dl.id} className={`rounded-lg border p-3 ${justAdded === dl.id ? "border-brand" : "border-border"} bg-surface`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-foreground">
                    <strong>{dl.date}</strong> · recorded by {dl.recordedBy}
                  </p>
                  {role === "ADMIN" && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => deleteDropOff(dl.id)}>
                      Delete
                    </Button>
                  )}
                </div>
                <p className="mt-1 text-muted-foreground">
                  {dl.lines.map((l) => `${l.quantity} x ${l.item}${l.note ? ` (${l.note})` : ""}`).join(" · ")}
                </p>
                {dl.note && <p className="mt-1 text-muted-foreground">{dl.note}</p>}
                {justAdded === dl.id && dl.photos.length === 0 && (
                  <p className="mt-2 text-xs text-foreground">Now take a photo of everything that was brought.</p>
                )}
                <PhotoAttachments
                  organizationId={organizationId}
                  kind="STATIONERY_DELIVERY"
                  targetId={dl.id}
                  photos={dl.photos}
                  canAdd
                  canRemove={role === "ADMIN"}
                  onChanged={load}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
