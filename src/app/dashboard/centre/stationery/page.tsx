"use client";

// Centre > Stationery (Dylan, 2 Dec 2026; docs/PLAN.md "Stationery").
// Each year parents pay the class's stationery fee or bring the items on
// its list. Here teachers (own class) and the office record which, and
// every drop-off with photos, so there's a dated record if a parent later
// disputes what was brought.

import { useCallback, useEffect, useState } from "react";
import { useOrg } from "../../OrgContext";
import { Badge, Button, Card, Label, PageHeader, Select } from "@/components/ui";
import { FEE_STATUS_LABEL, type FeeStatus } from "@/lib/stationeryCore";
import { ListEditor } from "./ListEditor";
import { ChildStationery } from "./ChildStationery";
import { MissingPanel } from "./MissingPanel";

export type ListItemRow = { id: string; name: string; quantity: number; notes: string | null };
export type ClassView = {
  year: number;
  class: { id: string; name: string };
  list: {
    id: string;
    hasFee: boolean;
    feeCents?: number | null;
    notes: string | null;
    items: ListItemRow[];
    files: { id: string; contentType: string; caption: string | null }[];
  } | null;
  children: {
    id: string;
    name: string;
    choice: "FEE" | "ITEMS" | null;
    feeStatus: FeeStatus | null;
    itemsComplete: number;
    itemsTotal: number;
    missingCount: number;
    dropOffs: number;
    lastDropOff: string | null;
  }[];
};

const thisYear = () => Number(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" }).slice(0, 4));

export default function StationeryPage() {
  const { organizationId, role, permissions } = useOrg();
  const isTeacher = role === "TEACHER";
  const isOffice = permissions.includes("MANAGE_CHILDREN");
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [classId, setClassId] = useState("");
  const [year, setYear] = useState(thisYear());
  const [view, setView] = useState<ClassView | null>(null);
  const [tab, setTab] = useState<"children" | "list" | "missing">("children");
  const [openChild, setOpenChild] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isTeacher) return;
    fetch(`/api/organizations/${organizationId}/categories`)
      .then((r) => r.json())
      .then((d) => {
        const list = ((d.categories ?? []) as { id: string; name: string; archived?: boolean }[]).filter((c) => !c.archived);
        setClasses(list);
        setClassId((current) => current || list[0]?.id || "");
      })
      .catch(() => setError("Couldn't load your classes."));
  }, [organizationId, isTeacher]);

  const load = useCallback(async () => {
    if (!isTeacher && !classId) return;
    setError(null);
    const qs = new URLSearchParams({ year: String(year), ...(isTeacher ? {} : { categoryId: classId }) });
    const res = await fetch(`/api/organizations/${organizationId}/stationery?${qs}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? "Couldn't load stationery.");
      setView(null);
      return;
    }
    setView(data);
  }, [organizationId, classId, year, isTeacher]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load when class/year change
    load();
  }, [load]);

  const years = [thisYear() - 1, thisYear(), thisYear() + 1];

  return (
    <div className="animate-in max-w-5xl">
      <PageHeader
        title="Stationery"
        description="Each child's parents pay the stationery fee or bring the items on the class list. Record which, and every drop-off with photos, so there's always a dated record."
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        {!isTeacher && (
          <div className="min-w-44">
            <Label htmlFor="cls">Class</Label>
            <Select id="cls" className="mt-1" value={classId} onChange={(e) => { setClassId(e.target.value); setOpenChild(null); }}>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div className="min-w-28">
          <Label htmlFor="yr">Year</Label>
          <Select id="yr" className="mt-1" value={year} onChange={(e) => { setYear(Number(e.target.value)); setOpenChild(null); }}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["children", "list", ...(isOffice ? ["missing"] : [])] as const).map((t) => (
            <Button key={t} size="sm" variant={tab === t ? "primary" : "secondary"} onClick={() => setTab(t as typeof tab)}>
              {t === "children" ? "Children" : t === "list" ? "The list" : "Still missing"}
            </Button>
          ))}
        </div>
      </Card>

      {error && <Card className="mb-4 p-4 text-sm text-danger">{error}</Card>}

      {view && tab === "list" && <ListEditor key={`${view.class.id}-${view.year}`} view={view} onSaved={load} />}

      {view && tab === "missing" && isOffice && <MissingPanel key={`${view.class.id}-${view.year}`} view={view} />}

      {view && tab === "children" && (
        <>
          {!view.list ? (
            <Card className="p-4 text-sm text-foreground">
              There&apos;s no {view.year} stationery list for {view.class.name} yet.{" "}
              <button type="button" className="font-medium text-brand underline" onClick={() => setTab("list")}>
                Add the list
              </button>{" "}
              first, then record each child here.
            </Card>
          ) : view.children.length === 0 ? (
            <Card className="p-4 text-sm text-muted-foreground">No children in {view.class.name}.</Card>
          ) : (
            <Card className="p-2 sm:p-4">
              <ul className="divide-y divide-border">
                {view.children.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="flex w-full flex-wrap items-center justify-between gap-2 px-2 py-3 text-left hover:bg-background"
                      onClick={() => setOpenChild(openChild === c.id ? null : c.id)}
                      aria-expanded={openChild === c.id}
                    >
                      <span className="text-sm font-medium text-foreground">{c.name}</span>
                      <span className="flex flex-wrap items-center gap-2">
                        {c.choice === null && <Badge>Not chosen yet</Badge>}
                        {c.choice === "FEE" && (
                          <Badge variant={c.feeStatus === "PAID" ? "success" : "accent"}>{c.feeStatus ? FEE_STATUS_LABEL[c.feeStatus] : "Paying the fee"}</Badge>
                        )}
                        {c.choice === "ITEMS" && (
                          <Badge variant={c.missingCount === 0 ? "success" : "accent"}>
                            {c.missingCount === 0 ? "All items in" : `Items: ${c.itemsComplete}/${c.itemsTotal} complete`}
                          </Badge>
                        )}
                        {c.dropOffs > 0 && (
                          <span className="text-xs text-muted-foreground">
                            {c.dropOffs} drop-off{c.dropOffs === 1 ? "" : "s"} · last {c.lastDropOff}
                          </span>
                        )}
                      </span>
                    </button>
                    {openChild === c.id && (
                      <div className="border-t border-border bg-background px-2 py-3 sm:px-4">
                        <ChildStationery childId={c.id} year={view.year} onChanged={load} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
