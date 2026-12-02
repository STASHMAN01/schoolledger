"use client";

// Accounting > Settings > New year (docs/PLAN.md "Year-end rollover",
// Dylan 2 Dec 2026). From 1 January: set each class's fee for the year,
// move each class up (or mark it leaving), optionally charge
// re-registration, then create the year's fees for every enrolled child.
// The work is done by src/lib/billing/newYear.ts.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useOrg } from "../../../OrgContext";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { formatCents } from "@/lib/formatMoney";

type ClassRow = { id: string; name: string; monthlyFeeCents: number | null; children: number; ownFee: number };
type Overview = {
  available: boolean;
  opensOn?: string;
  year: number;
  classes: ClassRow[];
  childrenEnrolled: number;
  childrenWithoutFees: number;
  reRegistrationCents: number | null;
  leavingValue: string;
};
type Summary = { feesCreatedFor: number; moved: number; leaving: number; reRegistrationCharged: number; failed: string[] };

const toCents = (rand: string) => {
  const n = Number(rand.replace(/\s/g, "").replace(",", "."));
  return rand.trim() === "" ? null : Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};
const toRand = (cents: number | null) => (cents == null ? "" : String(cents / 100));

export default function NewYearPage() {
  const { organizationId, role, currencyCode } = useOrg();
  const [ov, setOv] = useState<Overview | null>(null);
  const [fees, setFees] = useState<Record<string, string>>({});
  const [moves, setMoves] = useState<Record<string, string>>({});
  const [reReg, setReReg] = useState("");
  const [chargeReReg, setChargeReReg] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);

  const apply = useCallback((o: Overview) => {
    setOv(o);
    if (!o.available) return;
    setFees(Object.fromEntries(o.classes.map((c) => [c.id, toRand(c.monthlyFeeCents)])));
    setMoves(Object.fromEntries(o.classes.map((c) => [c.id, c.id])));
    setReReg(toRand(o.reRegistrationCents));
  }, []);

  useEffect(() => {
    if (role !== "ADMIN") return;
    fetch(`/api/organizations/${organizationId}/new-year`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) setError(d.error ?? "Couldn't load this page.");
        else apply(d);
      })
      .catch(() => setError("Couldn't load this page."));
  }, [organizationId, role, apply]);

  const money = (c: number) => formatCents(c, currencyCode);
  const reRegCents = chargeReReg ? toCents(reReg) : null;
  const invalid =
    !ov?.classes ||
    ov.classes.some((c) => Number.isNaN(toCents(fees[c.id] ?? ""))) ||
    (chargeReReg && (reRegCents == null || Number.isNaN(reRegCents) || reRegCents <= 0));

  const preview = useMemo(() => {
    if (!ov?.classes) return null;
    let monthly = 0;
    let leaving = 0;
    let moved = 0;
    for (const c of ov.classes) {
      const to = moves[c.id];
      if (to === ov.leavingValue) {
        leaving += c.children;
        continue;
      }
      if (to !== c.id) moved += c.children;
      const fee = toCents(fees[to] ?? "") ?? 0;
      monthly += (Number.isNaN(fee) ? 0 : fee) * (c.children - c.ownFee);
    }
    return { monthly, leaving, moved };
  }, [ov, fees, moves]);

  async function run() {
    if (!ov) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/organizations/${organizationId}/new-year`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year: ov.year,
          classFees: Object.fromEntries(ov.classes.map((c) => [c.id, toCents(fees[c.id] ?? "")])),
          moves: Object.fromEntries(Object.entries(moves).filter(([from, to]) => from !== to)),
          reRegistrationCents: chargeReReg ? reRegCents : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "That didn't work. Nothing was changed for the children not yet done; you can run it again.");
        return;
      }
      setSummary(data.summary);
      apply({ ...data.overview, leavingValue: ov.leavingValue });
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  if (role !== "ADMIN") {
    return (
      <div className="animate-in max-w-3xl">
        <PageHeader title="New year" />
        <Card className="p-4 text-sm text-muted-foreground">Only owners and admins can start a new year.</Card>
      </div>
    );
  }
  if (ov && !ov.available) {
    return (
      <div className="animate-in max-w-3xl">
        <PageHeader title={`Start ${ov.year}`} />
        <Card className="p-4 text-sm text-foreground">
          This opens on 1 January {ov.year}. Then you&apos;ll set {ov.year}&apos;s class fees, move classes up, choose a
          re-registration fee, and create {ov.year}&apos;s fees for every child in one go. Until then, nothing changes for
          parents: {ov.year}&apos;s months only start counting as owed once they&apos;ve been created.
        </Card>
      </div>
    );
  }
  if (!ov || !ov.classes) {
    return (
      <div className="animate-in max-w-3xl">
        <PageHeader title="New year" />
        <Card className="p-4 text-sm text-muted-foreground">{error ?? "Loading…"}</Card>
      </div>
    );
  }

  return (
    <div className="animate-in max-w-4xl">
      <PageHeader
        title={`Start ${ov.year}`}
        description={`Set this year's class fees, move classes up, and create ${ov.year}'s monthly fees for every child. Children's own fees, start and leaving dates, and credit are applied as usual. Safe to run again: nothing is charged twice.`}
      />

      <Card className="mb-4 p-4 text-sm">
        {ov.childrenWithoutFees === 0 ? (
          <p className="text-foreground">All {ov.childrenEnrolled} enrolled children have {ov.year} fees.</p>
        ) : (
          <p className="text-foreground">
            <strong>{ov.childrenWithoutFees}</strong> of {ov.childrenEnrolled} enrolled children have no {ov.year} fees yet.
          </p>
        )}
      </Card>

      {summary && (
        <Card className="mb-4 p-4 text-sm text-foreground">
          <p className="font-medium">Done.</p>
          <p className="mt-1">
            {ov.year} fees made for {summary.feesCreatedFor} children · {summary.moved} moved class · {summary.leaving} marked as
            left · re-registration charged to {summary.reRegistrationCharged}.
          </p>
          {summary.failed.length > 0 && (
            <p className="mt-1 text-danger">{summary.failed.length} children couldn&apos;t be done. Run it again; if it keeps happening, tell support.</p>
          )}
        </Card>
      )}

      <Card className="mb-4 p-4">
        <div className="hidden grid-cols-[1fr_9rem_12rem] gap-3 pb-2 text-xs font-medium text-muted-foreground sm:grid">
          <span>Class (children now)</span>
          <span>Monthly fee {ov.year}</span>
          <span>In {ov.year} these children go to</span>
        </div>
        <ul className="divide-y divide-border">
          {ov.classes.map((c) => (
            <li key={c.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_9rem_12rem] sm:items-center sm:gap-3">
              <div className="text-sm text-foreground">
                {c.name} <span className="text-muted-foreground">({c.children})</span>
                {c.ownFee > 0 && <p className="text-xs text-muted-foreground">{c.ownFee} with their own fee (kept)</p>}
              </div>
              <div>
                <Label htmlFor={`fee-${c.id}`} className="sm:sr-only">
                  Monthly fee {ov.year}
                </Label>
                <Input
                  id={`fee-${c.id}`}
                  inputMode="decimal"
                  value={fees[c.id] ?? ""}
                  onChange={(e) => setFees({ ...fees, [c.id]: e.target.value })}
                  placeholder="0"
                />
              </div>
              <Select value={moves[c.id]} onChange={(e) => setMoves({ ...moves, [c.id]: e.target.value })} aria-label={`Where ${c.name} goes`}>
                <option value={c.id}>Stay in {c.name}</option>
                {ov.classes
                  .filter((o) => o.id !== c.id)
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      Move to {o.name}
                    </option>
                  ))}
                <option value={ov.leavingValue}>Leaving (left 31 Dec {ov.year - 1})</option>
              </Select>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          Fees are in rand. A child moved up pays the fee of the class they move to. Leaving children keep everything on
          file (and anything they still owe); they just stop being billed.
        </p>
      </Card>

      <Card className="mb-4 p-4 text-sm">
        <label className="flex items-center gap-2 text-foreground">
          <input type="checkbox" checked={chargeReReg} onChange={(e) => setChargeReReg(e.target.checked)} />
          Charge an annual re-registration fee to returning children
        </label>
        {chargeReReg && (
          <div className="mt-2 max-w-48">
            <Label htmlFor="rereg">Re-registration fee (rand)</Label>
            <Input id="rereg" inputMode="decimal" value={reReg} onChange={(e) => setReReg(e.target.value)} className="mt-1" />
          </div>
        )}
      </Card>

      {preview && (
        <Card className="mb-4 p-4 text-sm text-foreground">
          <p>
            About <strong>{money(preview.monthly)}</strong> a month in class fees (children with their own fee not included) ·{" "}
            {preview.moved} children move class · {preview.leaving} leave
            {chargeReReg && reRegCents ? ` · re-registration ${money(reRegCents)} each for returning children` : ""}.
          </p>
          {error && <p className="mt-2 text-danger">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!confirming ? (
              <Button disabled={invalid || busy} onClick={() => setConfirming(true)}>
                Create {ov.year} fees
              </Button>
            ) : (
              <>
                <Button disabled={busy} onClick={run}>
                  {busy ? "Working… (don't close this page)" : `Yes, start ${ov.year}`}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </>
            )}
          </div>
          {confirming && (
            <p className="mt-2 text-xs text-muted-foreground">
              This updates the class fees, moves the children and adds {ov.year}&apos;s fees to every child&apos;s statement.
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
