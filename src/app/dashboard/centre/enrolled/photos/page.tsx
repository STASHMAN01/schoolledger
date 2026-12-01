"use client";

// Bulk profile photos (docs/PLAN.md "Claude connector", step 5; Dylan,
// 1 Dec 2026: name the pictures in a folder and upload them all at once).
// Pick a folder or several photos named after the children; each file is
// matched to a child by name (src/lib/photoMatch.ts, never guessing),
// shown for review, then saved one by one through the same PATCH the
// child's profile uses. Only children with photo consent on file get a
// photo, as everywhere else in the app.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useOrg } from "../../../OrgContext";
import { Badge, Button, Card, Label, PageHeader, Select } from "@/components/ui";
import { compressImageToDataUrl } from "@/components/ImageUploadField";
import { matchPhotoToChild } from "@/lib/photoMatch";

type Child = {
  id: string;
  firstName: string;
  lastName: string;
  category: { id: string; name: string };
  photoConsentGiven: boolean;
  photoImage: string | null;
};
type ClassOption = { id: string; name: string; archived?: boolean };
type Row = {
  key: string;
  file: File;
  preview: string;
  childId: string; // "" = don't use
  note: string;
  status?: "saved" | "error";
  error?: string;
};

const IMAGE = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

export default function BulkPhotosPage() {
  const { organizationId, permissions } = useOrg();
  const canManage = permissions.includes("MANAGE_CHILDREN");
  const base = `/api/organizations/${organizationId}`;
  const [children, setChildren] = useState<Child[] | null>(null);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [classId, setClassId] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch(`${base}/children`).then((r) => r.json()), fetch(`${base}/categories`).then((r) => r.json())])
      .then(([c, k]) => {
        if (cancelled) return;
        setChildren((c.children ?? []) as Child[]);
        setClasses(((k.categories ?? []) as ClassOption[]).filter((x) => !x.archived));
      })
      .catch(() => !cancelled && setError("Couldn't load your children. Please refresh the page."));
    return () => {
      cancelled = true;
    };
  }, [base]);

  // Release the thumbnails' memory on "Start again" and when leaving the page.
  const previews = useRef<string[]>([]);
  useEffect(() => () => previews.current.forEach((u) => URL.revokeObjectURL(u)), []);
  function startAgain() {
    previews.current.forEach((u) => URL.revokeObjectURL(u));
    previews.current = [];
    setRows([]);
  }

  const pool = useMemo(
    () => (children ?? []).filter((c) => !classId || c.category.id === classId),
    [children, classId]
  );
  const byId = useMemo(() => new Map((children ?? []).map((c) => [c.id, c])), [children]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const files = Array.from(list).filter((f) => f.type.startsWith("image/") || IMAGE.test(f.name));
    const used = new Set(rows.map((r) => r.childId).filter(Boolean));
    const next: Row[] = files.map((file, i) => {
      const m = matchPhotoToChild(file.name, pool);
      let childId = m.childId ?? "";
      let note = "how" in m ? `Matched by ${m.how}` : m.reason;
      if (childId && used.has(childId)) {
        note = "Another photo already matched this child";
        childId = "";
      }
      if (childId) used.add(childId);
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      return { key: `${Date.now()}-${i}-${file.name}`, file, preview, childId, note };
    });
    setRows((r) => [...r, ...next]);
  }

  function setChild(key: string, childId: string) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, childId, note: childId ? "Chosen by hand" : "Won't be used" } : r)));
  }

  const toSave = rows.filter((r) => r.childId && r.status !== "saved" && byId.get(r.childId)?.photoConsentGiven);
  const duplicateChild = (() => {
    const seen = new Set<string>();
    for (const r of rows) {
      if (!r.childId || r.status === "saved") continue;
      if (seen.has(r.childId)) return byId.get(r.childId);
      seen.add(r.childId);
    }
    return undefined;
  })();

  async function save() {
    setSaving(true);
    setError(null);
    for (const row of toSave) {
      try {
        const dataUrl = await compressImageToDataUrl(row.file);
        const res = await fetch(`${base}/children/${row.childId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ photoImage: dataUrl }),
        });
        const data = await res.json().catch(() => ({}));
        setRows((rs) =>
          rs.map((r) => (r.key === row.key ? (res.ok ? { ...r, status: "saved" } : { ...r, status: "error", error: data.error ?? "Didn't save" }) : r))
        );
      } catch {
        setRows((rs) => rs.map((r) => (r.key === row.key ? { ...r, status: "error", error: "Couldn't read this photo" } : r)));
      }
    }
    setSaving(false);
  }

  if (!canManage) {
    return (
      <div className="animate-in max-w-3xl">
        <PageHeader title="Bulk profile photos" />
        <Card className="p-4 text-sm text-muted-foreground">You don&apos;t have permission to change children&apos;s details.</Card>
      </div>
    );
  }

  const stillMissing = pool.filter((c) => c.photoConsentGiven && !c.photoImage && !rows.some((r) => r.childId === c.id && r.status === "saved"));
  const noConsent = pool.filter((c) => !c.photoConsentGiven);

  return (
    <div className="animate-in max-w-4xl">
      <PageHeader
        title="Bulk profile photos"
        description="Name each photo after the child (e.g. “Thandi Mokoena.jpg”), then choose the folder or the photos. Each one is matched to a child for you to check before saving."
      />

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-48">
            <Label htmlFor="cls">Class (optional)</Label>
            <Select id="cls" className="mt-1" value={classId} onChange={(e) => setClassId(e.target.value)} disabled={rows.length > 0}>
              <option value="">Whole school</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <label className="transition-standard inline-flex min-h-11 cursor-pointer items-center rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-hover sm:min-h-0">
            Choose photos
            <input type="file" accept="image/*" multiple className="sr-only" disabled={!children} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <label className="transition-standard inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-background sm:min-h-0">
            Choose a folder
            <input
              type="file"
              multiple
              className="sr-only"
              disabled={!children}
              // Folder picking (desktop browsers); phones use "Choose photos".
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }}
            />
          </label>
          {rows.length > 0 && (
            <Button variant="ghost" size="sm" disabled={saving} onClick={startAgain}>
              Start again
            </Button>
          )}
        </div>
        {noConsent.length > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            {noConsent.length} {noConsent.length === 1 ? "child has" : "children have"} no photo consent on file, so no photo will be saved for them. Tick consent on the child&apos;s profile first.
          </p>
        )}
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      </Card>

      {rows.length > 0 && (
        <Card className="mb-4 p-4">
          <ul className="divide-y divide-border">
            {rows.map((r) => {
              const child = r.childId ? byId.get(r.childId) : undefined;
              return (
                <li key={r.key} className="flex flex-wrap items-center gap-3 py-3">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local preview of a file not yet uploaded */}
                  <img src={r.preview} alt="" className="h-14 w-14 rounded-full object-cover" />
                  <div className="min-w-40 flex-1">
                    <p className="truncate text-sm text-foreground">{r.file.name}</p>
                    <p className="text-xs text-muted-foreground">{r.note}</p>
                  </div>
                  <Select
                    className="w-56"
                    value={r.childId}
                    disabled={saving || r.status === "saved"}
                    onChange={(e) => setChild(r.key, e.target.value)}
                  >
                    <option value="">Don&apos;t use this photo</option>
                    {pool.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName} · {c.category.name}
                      </option>
                    ))}
                  </Select>
                  <div className="w-40 text-xs">
                    {r.status === "saved" ? (
                      <Badge variant="success">Saved</Badge>
                    ) : r.status === "error" ? (
                      <span className="text-danger">{r.error}</span>
                    ) : child && !child.photoConsentGiven ? (
                      <span className="text-danger">No photo consent: won&apos;t save</span>
                    ) : child?.photoImage ? (
                      <span className="text-muted-foreground">Replaces current photo</span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button disabled={saving || toSave.length === 0 || !!duplicateChild} onClick={save}>
              {saving ? "Saving…" : `Save ${toSave.length} photo${toSave.length === 1 ? "" : "s"}`}
            </Button>
            {duplicateChild && (
              <span className="text-sm text-danger">
                Two photos are set for {duplicateChild.firstName} {duplicateChild.lastName}. Choose one.
              </span>
            )}
          </div>
        </Card>
      )}

      {children && (
        <Card className="p-4 text-sm">
          <p className="font-medium text-foreground">
            Still without a photo{classId ? " in this class" : ""}: {stillMissing.length}
          </p>
          {stillMissing.length > 0 && (
            <p className="mt-1 text-muted-foreground">
              {stillMissing.map((c, i) => (
                <span key={c.id}>
                  {i > 0 && ", "}
                  <Link href={`/dashboard/centre/children/${c.id}`} className="hover:underline">
                    {c.firstName} {c.lastName}
                  </Link>
                </span>
              ))}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
