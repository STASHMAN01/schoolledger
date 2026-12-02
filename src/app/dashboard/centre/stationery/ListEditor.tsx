"use client";

import { useState } from "react";
import { useOrg } from "../../OrgContext";
import { Button, Card, Input, Label, Textarea } from "@/components/ui";
import { PhotoAttachments } from "@/components/PhotoAttachments";
import { parseStationeryText } from "@/lib/stationeryCore";
import { formatCents } from "@/lib/formatMoney";
import type { ClassView } from "./page";

type Row = { key: string; id?: string; name: string; quantity: string; notes: string };

let counter = 0;
const newKey = () => `n${++counter}`;

export function ListEditor({ view, onSaved }: { view: ClassView; onSaved: () => void }) {
  const { organizationId, role, permissions, currencyCode } = useOrg();
  const canFee = permissions.includes("VIEW_MONEY");
  const [rows, setRows] = useState<Row[]>(
    (view.list?.items ?? []).map((i) => ({ key: i.id, id: i.id, name: i.name, quantity: String(i.quantity), notes: i.notes ?? "" }))
  );
  const [fee, setFee] = useState(view.list?.feeCents != null ? String(view.list.feeCents / 100) : "");
  const [notes, setNotes] = useState(view.list?.notes ?? "");
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function addPasted() {
    const parsed = parseStationeryText(paste);
    setRows((r) => [...r, ...parsed.map((p) => ({ key: newKey(), name: p.name, quantity: String(p.quantity), notes: p.notes ?? "" }))]);
    setPaste("");
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const items = rows
      .filter((r) => r.name.trim())
      .map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), quantity: Math.max(1, Math.min(100, Number(r.quantity) || 1)), notes: r.notes.trim() || null }));
    const feeCents = fee.trim() === "" ? null : Math.round(Number(fee.replace(",", ".")) * 100);
    if (canFee && feeCents !== null && (!Number.isFinite(feeCents) || feeCents < 0)) {
      setBusy(false);
      setMessage({ ok: false, text: "The fee should be an amount in rand, e.g. 850." });
      return;
    }
    const res = await fetch(`/api/organizations/${organizationId}/stationery`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(role === "TEACHER" ? {} : { categoryId: view.class.id }),
        year: view.year,
        notes: notes.trim() || null,
        items,
        ...(canFee ? { feeCents } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage({ ok: false, text: data.error ?? "That didn't save." });
      return;
    }
    setRows((data.items as { id: string; name: string; quantity: number; notes: string | null }[]).map((i) => ({
      key: i.id,
      id: i.id,
      name: i.name,
      quantity: String(i.quantity),
      notes: i.notes ?? "",
    })));
    setMessage({ ok: true, text: "Saved." });
    onSaved();
  }

  return (
    <Card className="p-4">
      <p className="text-sm font-medium text-foreground">
        {view.class.name} · {view.year} stationery list
      </p>

      {canFee ? (
        <div className="mt-3 max-w-56">
          <Label htmlFor="fee">Stationery fee instead of items (rand)</Label>
          <Input id="fee" className="mt-1" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="e.g. 850" />
          <p className="mt-1 text-xs text-muted-foreground">
            Parents who choose to pay get this as a one-time charge on their account. Changing it later doesn&apos;t change charges already made
            {view.list?.feeCents ? ` (now ${formatCents(view.list.feeCents, currencyCode)})` : ""}.
          </p>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          {view.list?.hasFee ? "Parents can pay a stationery fee instead (set by the office)." : "The office sets the stationery fee."}
        </p>
      )}

      <div className="mt-4">
        <Label htmlFor="paste">Paste the list (one item per line, e.g. &quot;2 x Glue stick (Pritt 43g)&quot;)</Label>
        <Textarea id="paste" className="mt-1" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} />
        <Button size="sm" variant="secondary" className="mt-2" disabled={!paste.trim()} onClick={addPasted}>
          Add these items
        </Button>
      </div>

      <div className="mt-4">
        <div className="hidden grid-cols-[1fr_5rem_1fr_2.5rem] gap-2 pb-1 text-xs font-medium text-muted-foreground sm:grid">
          <span>Item</span>
          <span>How many</span>
          <span>Brand / size / colour</span>
          <span />
        </div>
        <ul className="flex flex-col gap-2">
          {rows.map((r, i) => (
            <li key={r.key} className="grid grid-cols-[1fr_5rem] gap-2 sm:grid-cols-[1fr_5rem_1fr_2.5rem]">
              <Input aria-label="Item" value={r.name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <Input aria-label="How many" inputMode="numeric" value={r.quantity} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
              <Input aria-label="Brand / notes" value={r.notes} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, notes: e.target.value } : x)))} />
              <Button size="sm" variant="ghost" aria-label={`Remove ${r.name || "item"}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                ×
              </Button>
            </li>
          ))}
        </ul>
        <Button size="sm" variant="secondary" className="mt-2" onClick={() => setRows([...rows, { key: newKey(), name: "", quantity: "1", notes: "" }])}>
          Add an item
        </Button>
      </div>

      <div className="mt-4">
        <Label htmlFor="notes">Notes for this list (optional)</Label>
        <Textarea id="notes" className="mt-1" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save list"}
        </Button>
        {message && <span className={`text-sm ${message.ok ? "text-foreground" : "text-danger"}`}>{message.text}</span>}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Removing an item takes it off the list; drop-offs that already included it still show it.
      </p>

      {view.list && (
        <div className="mt-5 border-t border-border pt-4">
          <p className="text-sm font-medium text-foreground">The printed list (photo or PDF)</p>
          <PhotoAttachments
            organizationId={organizationId}
            kind="STATIONERY_LIST"
            targetId={view.list.id}
            photos={view.list.files}
            canAdd
            canRemove={role === "ADMIN"}
            onChanged={onSaved}
          />
        </div>
      )}
    </Card>
  );
}
