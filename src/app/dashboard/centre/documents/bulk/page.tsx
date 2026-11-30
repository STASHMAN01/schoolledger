"use client";

// Bulk document upload (Dylan, 30 Nov 2026): one PDF (or several photos)
// with a whole class's birth certificates. Each page is read on this
// device, matched to a child in the chosen class by name, shown for
// checking, then saved: the page becomes that child's birth certificate
// and the blanks are filled in (child's ID number -- which also gives date
// of birth and gender -- and each parent's name and ID number). Nothing
// already typed is overwritten (src/lib/ocr/bulkMatch.ts). Phone numbers
// and addresses aren't on a birth certificate, so they're still typed.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useOrg, useHasPermission } from "../../../OrgContext";
import { Badge, Button, Card, Label, PageHeader, Select } from "@/components/ui";
import type { ScannedPerson } from "@/lib/ocr/documentFields";
import { matchPages, planFill, type ClassChild, type ProfileGuardian } from "@/lib/ocr/bulkMatch";
import { canvasToDocumentDataUrl, pdfPages, photoToCanvas, readPeople } from "@/lib/ocr/readDocument";
import { describeSaId, parseSaId } from "@/lib/saId";

type ClassOption = { id: string; name: string; archived: boolean };

type Page = {
  n: number; // 1-based, in upload order
  dataUrl: string;
  thumb: string;
  lines: string[];
  people: ScannedPerson[];
  childId: string; // "" = don't save
};

type Result = { childId: string; name: string; done: string[]; missing: string[]; error?: string };

const ROLE_LABELS: Record<ScannedPerson["role"], string> = { child: "Child", mother: "Mother", father: "Father", parent: "Parent" };

function thumbnail(canvas: HTMLCanvasElement): string {
  const scale = Math.min(1, 240 / Math.max(canvas.width, canvas.height));
  const t = document.createElement("canvas");
  t.width = Math.round(canvas.width * scale);
  t.height = Math.round(canvas.height * scale);
  t.getContext("2d")!.drawImage(canvas, 0, 0, t.width, t.height);
  return t.toDataURL("image/jpeg", 0.7);
}

function describePerson(p: ScannedPerson): string {
  const name = `${p.firstName} ${p.lastName}`.trim() || "name not read";
  const info = parseSaId(p.idNumber);
  return `${name} · ${p.idNumber ? `ID ${p.idNumber}` : "no ID number"}${info ? ` (${describeSaId(info).toLowerCase()})` : ""}`;
}

export default function BulkDocumentsPage() {
  const { organizationId } = useOrg();
  const canManage = useHasPermission("MANAGE_CHILDREN");
  const base = `/api/organizations/${organizationId}`;

  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [classId, setClassId] = useState("");
  const [children, setChildren] = useState<ClassChild[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [pages, setPages] = useState<Page[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${base}/categories`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setClasses(((d.categories ?? []) as ClassOption[]).filter((c) => !c.archived));
      })
      .catch(() => !cancelled && setError("Couldn't load your classes. Please refresh the page."));
    return () => {
      cancelled = true;
    };
  }, [base]);

  async function chooseClass(id: string) {
    setClassId(id);
    setPages(null);
    setResults(null);
    setChildren([]);
    if (!id) return;
    const res = await fetch(`${base}/children?categoryId=${encodeURIComponent(id)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? "Couldn't load the children in that class.");
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    setChildren(
      (data.children as (ClassChild & { exitDate: string | null })[])
        .filter((c) => !c.exitDate || c.exitDate.slice(0, 10) >= today)
        .map((c) => ({ id: c.id, firstName: c.firstName, lastName: c.lastName, childIdNumber: c.childIdNumber ?? null }))
    );
  }

  async function read() {
    setError(null);
    setResults(null);
    setPages(null);
    try {
      // Every page as a picture, in upload order.
      const canvases: HTMLCanvasElement[] = [];
      for (const file of files) {
        if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
          canvases.push(...(await pdfPages(file, (n, total) => setStatus(`Opening ${file.name}: page ${n} of ${total}…`))));
        } else {
          setStatus(`Opening ${file.name}…`);
          canvases.push(await photoToCanvas(file));
        }
      }
      if (canvases.length === 0) {
        setError("No pages found in those files.");
        return;
      }
      const readPages: Page[] = [];
      for (let i = 0; i < canvases.length; i++) {
        const prefix = `Reading page ${i + 1} of ${canvases.length}`;
        setStatus(i === 0 ? `${prefix} (the first time on this device the scanner gets ready first)…` : `${prefix}…`);
        const { lines, people } = await readPeople(canvases[i], (s) => setStatus(`${prefix}: ${s}`));
        readPages.push({ n: i + 1, dataUrl: canvasToDocumentDataUrl(canvases[i]), thumb: thumbnail(canvases[i]), lines, people, childId: "" });
      }
      const matches = matchPages(
        readPages.map((p) => p.people.find((x) => x.role === "child") ?? null),
        children
      );
      setPages(readPages.map((p, i) => ({ ...p, childId: matches.get(i) ?? "" })));
    } catch (err) {
      setError(`The documents couldn't be read: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStatus(null);
    }
  }

  async function save() {
    if (!pages) return;
    const toSave = pages.filter((p) => p.childId);
    const out: Result[] = [];
    for (let i = 0; i < toSave.length; i++) {
      const page = toSave[i];
      const child = children.find((c) => c.id === page.childId)!;
      const name = `${child.firstName} ${child.lastName}`;
      setStatus(`Saving ${i + 1} of ${toSave.length}: ${name}…`);
      const r: Result = { childId: child.id, name, done: [], missing: [] };
      try {
        const json = (method: string, url: string, body?: unknown) =>
          fetch(url, {
            method,
            headers: body ? { "Content-Type": "application/json" } : undefined,
            body: body ? JSON.stringify(body) : undefined,
          }).then(async (res) => {
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
            return data;
          });

        await json("POST", `${base}/children/${child.id}/documents`, {
          type: "BIRTH_CERTIFICATE",
          fileName: `${name} - birth certificate (page ${page.n}).jpg`,
          file: page.dataUrl,
        });
        r.done.push("birth certificate saved");

        const { child: profile } = (await json("GET", `${base}/children/${child.id}`)) as {
          child: { childIdNumber: string | null; guardians: ProfileGuardian[] };
        };
        const plan = planFill(page.people, profile);
        for (const u of plan.guardianUpdates) {
          await json("PATCH", `${base}/children/${child.id}/guardians/${u.guardianId}`, u.patch);
          r.done.push(`${u.label}'s details filled in`);
        }
        for (const c of plan.guardianCreates) {
          await json("POST", `${base}/children/${child.id}/guardians`, c.body);
          r.done.push(`${c.label} added`);
        }
        if (plan.childPatch.childIdNumber) {
          await json("PATCH", `${base}/children/${child.id}`, plan.childPatch);
          r.done.push("child's ID number (and date of birth/gender where blank)");
        }
        r.missing = plan.missing;
      } catch (err) {
        r.error = err instanceof Error ? err.message : String(err);
      }
      out.push(r);
    }
    setStatus(null);
    setResults(out);
    setPages(null);
    setFiles([]);
    if (inputRef.current) inputRef.current.value = "";
  }

  if (!canManage) {
    return <p className="text-sm text-muted-foreground">You don&apos;t have access to upload documents.</p>;
  }

  const className = classes.find((c) => c.id === classId)?.name ?? "";
  const used = new Set((pages ?? []).map((p) => p.childId).filter(Boolean));
  const withoutPage = pages ? children.filter((c) => !used.has(c.id)) : [];
  const matched = pages?.filter((p) => p.childId).length ?? 0;

  return (
    <div className="animate-in">
      <PageHeader
        title="Bulk upload documents"
        description="Upload a whole class's birth certificates at once. Each one is matched to a child and their details are filled in."
      />
      <p className="mb-4 text-sm">
        <Link href="/dashboard/centre/documents" className="text-brand underline">
          ← Back to missing documents
        </Link>
      </p>

      {error && <p className="mb-4 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}

      {!pages && !results && (
        <Card as="div" className="flex flex-col gap-4 p-5">
          <div>
            <Label htmlFor="bulk-class">1. Select class</Label>
            <Select id="bulk-class" value={classId} onChange={(e) => chooseClass(e.target.value)} disabled={status !== null}>
              <option value="">Choose a class…</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            {classId && <p className="mt-1 text-xs text-muted-foreground">{children.length} children in {className}.</p>}
          </div>
          {classId && (
            <div>
              <Label htmlFor="bulk-files">2. Upload the birth certificates</Label>
              <input
                ref={inputRef}
                id="bulk-files"
                type="file"
                accept="application/pdf,image/*"
                multiple
                className="mt-1 block text-sm"
                disabled={status !== null}
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                One PDF with every certificate (one per page), or several photos. Copies are fine.
              </p>
            </div>
          )}
          {classId && (
            <div>
              <Button type="button" onClick={read} disabled={files.length === 0 || status !== null || children.length === 0}>
                {status ? "Reading…" : "3. Read documents"}
              </Button>
            </div>
          )}
          {status && <p className="text-sm text-muted-foreground">{status}</p>}
        </Card>
      )}

      {pages && (
        <div className="flex flex-col gap-4">
          <Card as="div" className="p-5 text-sm">
            <h2 className="font-display mb-2 text-base font-semibold text-foreground">What was found</h2>
            <ul className="flex flex-col gap-1 text-foreground">
              <li>
                {pages.length} page{pages.length === 1 ? "" : "s"} read · <strong>{matched}</strong> matched to a child in{" "}
                {className}
              </li>
              {pages.length - matched > 0 && (
                <li className="text-danger">
                  {pages.length - matched} page{pages.length - matched === 1 ? "" : "s"} not matched — choose the child below, or
                  leave it out.
                </li>
              )}
              {withoutPage.length > 0 && (
                <li className="text-muted-foreground">
                  No certificate for: {withoutPage.map((c) => `${c.firstName} ${c.lastName}`).join(", ")}
                </li>
              )}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              Saving adds each page as that child&apos;s birth certificate and fills in only what&apos;s still empty: the
              child&apos;s ID number (which also gives date of birth and gender) and each parent&apos;s name and ID number.
              Nothing already typed is changed. Phone numbers and addresses aren&apos;t on a birth certificate.
            </p>
          </Card>

          {pages.map((p, i) => {
            const plan = planFill(p.people, { childIdNumber: null, guardians: [] });
            return (
              <Card as="div" key={p.n} className="flex flex-col gap-3 p-4 sm:flex-row">
                {/* eslint-disable-next-line @next/next/no-img-element -- local data: URL */}
                <img src={p.thumb} alt={`Page ${p.n}`} className="h-40 w-auto self-start rounded border border-border object-contain" />
                <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">Page {p.n}</span>
                    {p.childId ? <Badge variant="success">Matched</Badge> : <Badge variant="danger">Choose the child</Badge>}
                  </div>
                  <div>
                    <Label htmlFor={`bulk-child-${i}`}>Child</Label>
                    <Select
                      id={`bulk-child-${i}`}
                      value={p.childId}
                      onChange={(e) =>
                        setPages((prev) => prev && prev.map((x, j) => (j === i ? { ...x, childId: e.target.value } : x)))
                      }
                    >
                      <option value="">— Don&apos;t save this page —</option>
                      {children.map((c) => (
                        <option key={c.id} value={c.id} disabled={c.id !== p.childId && used.has(c.id)}>
                          {c.firstName} {c.lastName}
                          {c.id !== p.childId && used.has(c.id) ? " (has a page)" : ""}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {p.people.length > 0 ? (
                    <ul className="flex flex-col gap-0.5 text-foreground">
                      {p.people.map((person, k) => (
                        <li key={k}>
                          <span className="text-muted-foreground">{ROLE_LABELS[person.role]}:</span> {describePerson(person)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground">No names or ID numbers could be read from this page.</p>
                  )}
                  {plan.missing.length > 0 && (
                    <p className="text-xs text-danger">Not found: {plan.missing.join(", ")}</p>
                  )}
                  {p.lines.length > 0 && (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-brand">What was read ({p.lines.length} lines)</summary>
                      <ol className="mt-1 max-h-48 overflow-y-auto text-foreground">
                        {p.lines.map((l, k) => (
                          <li key={k} className="break-words">
                            {l}
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </div>
              </Card>
            );
          })}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={save} disabled={status !== null || matched === 0}>
              {status ? "Saving…" : `Save ${matched} certificate${matched === 1 ? "" : "s"}`}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setPages(null)} disabled={status !== null}>
              Start again
            </Button>
            {status && <span className="text-sm text-muted-foreground">{status}</span>}
          </div>
        </div>
      )}

      {results && (
        <Card as="div" className="flex flex-col gap-3 p-5">
          <h2 className="font-display text-base font-semibold text-foreground">Done</h2>
          <p className="text-sm text-muted-foreground">
            Saved for {results.filter((r) => !r.error).length} of {results.length} children. Open a child to add phone
            numbers and addresses.
          </p>
          <ul className="flex flex-col divide-y divide-border text-sm">
            {results.map((r) => (
              <li key={r.childId} className="py-2">
                <Link href={`/dashboard/centre/children/${r.childId}`} className="font-medium text-brand underline">
                  {r.name}
                </Link>
                {r.error ? (
                  <p className="text-danger">Not saved: {r.error}</p>
                ) : (
                  <>
                    <p className="text-foreground">{r.done.join(" · ")}</p>
                    {r.missing.length > 0 && <p className="text-xs text-danger">Still missing: {r.missing.join(", ")}</p>}
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setResults(null);
                void chooseClass(classId); // reload what's now on file
              }}
            >
              Upload another class
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
