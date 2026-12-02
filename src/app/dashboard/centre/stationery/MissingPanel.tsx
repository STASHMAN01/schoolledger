"use client";

import { useCallback, useEffect, useState } from "react";
import { useOrg } from "../../OrgContext";
import { Button, Card } from "@/components/ui";
import type { ClassView } from "./page";

type Row = { childId: string; child: string; missing: string[]; hasEmail: boolean };

export function MissingPanel({ view }: { view: ClassView }) {
  const { organizationId } = useOrg();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!view.list) return;
    const res = await fetch(`/api/organizations/${organizationId}/stationery/remind?categoryId=${view.class.id}&year=${view.year}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? "Couldn't load.");
      return;
    }
    setRows(data.children);
    setPicked(new Set((data.children as Row[]).filter((r) => r.hasEmail).map((r) => r.childId)));
  }, [organizationId, view]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
    load();
  }, [load]);

  async function send() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/organizations/${organizationId}/stationery/remind`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryId: view.class.id, year: view.year, childIds: [...picked] }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setConfirming(false);
    if (!res.ok) {
      setError(data.error ?? "The emails didn't send.");
      return;
    }
    setResult(`Sent to ${data.sent} parent${data.sent === 1 ? "" : "s"}${data.failed ? `, ${data.failed} failed` : ""}.`);
  }

  if (!view.list) return <Card className="p-4 text-sm text-muted-foreground">No {view.year} list for {view.class.name} yet.</Card>;
  if (!rows) return <Card className="p-4 text-sm text-muted-foreground">{error ?? "Loading…"}</Card>;

  return (
    <Card className="p-4 text-sm">
      <p className="font-medium text-foreground">
        Still missing in {view.class.name} ({view.year}): {rows.length} {rows.length === 1 ? "child" : "children"}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">Children whose parents chose to bring the items and haven&apos;t brought everything yet.</p>
      {rows.length > 0 && (
        <>
          <ul className="mt-3 divide-y divide-border">
            {rows.map((r) => (
              <li key={r.childId} className="flex gap-3 py-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={!r.hasEmail}
                  checked={picked.has(r.childId)}
                  aria-label={`Email ${r.child}'s parent`}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(r.childId);
                    else next.delete(r.childId);
                    setPicked(next);
                  }}
                />
                <div>
                  <p className="text-foreground">
                    {r.child} {!r.hasEmail && <span className="text-xs text-muted-foreground">(no parent email on file)</span>}
                  </p>
                  <p className="text-muted-foreground">{r.missing.join(" · ")}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!confirming ? (
              <Button disabled={picked.size === 0 || busy} onClick={() => setConfirming(true)}>
                Email {picked.size} parent{picked.size === 1 ? "" : "s"} what&apos;s missing
              </Button>
            ) : (
              <>
                <Button disabled={busy} onClick={send}>
                  {busy ? "Sending…" : `Yes, send ${picked.size} email${picked.size === 1 ? "" : "s"}`}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </>
            )}
          </div>
          {confirming && (
            <p className="mt-2 text-xs text-muted-foreground">
              Each parent gets an email from the school listing exactly the items still missing for their child, and that they can reply if they think the record is wrong.
            </p>
          )}
        </>
      )}
      {result && <p className="mt-2 text-foreground">{result}</p>}
      {error && <p className="mt-2 text-danger">{error}</p>}
    </Card>
  );
}
