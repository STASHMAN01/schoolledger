"use client";

// "Edit details" for a child after they were added (Dylan, 25 Sept): name,
// class, start and leaving dates, the child's own monthly fee (money roles
// only) and ID numbers. Used on BOTH the Accounting child page and the
// Centre profile -- it's one child record, so a change here shows on both.
//
// Changes that affect fees (class, own fee, dates) are previewed first:
// the server says how many unpaid monthly charges would be repriced,
// cancelled or brought back (lib/billing/planAdjust.ts), and nothing is
// saved until the person confirms. Paid and part-paid months never change.
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Button, Card, Input, Label, Select } from "@/components/ui";
import { formatCents } from "@/lib/formatMoney";
import { SaIdHint } from "@/components/SaIdHint";
import { pickBillingGuardianId } from "@/lib/billingContact";
import { isGenericRelationship, parseSaId, relationshipForGender } from "@/lib/saId";
import { DocumentScanner, type ScannedPhoto } from "@/components/DocumentScanner";
import type { ScannedPerson } from "@/lib/ocr/documentFields";
import { documentLabel } from "@/lib/documents";

// Parents/guardians on file (Centre profile only). With these, Edit details
// also edits the parents' basics (Dylan, 30 Nov 2026: children were added
// with just a name, and the parents' details are filled in later from the
// paper forms) -- name, phone, email, ID number, occupation, address.
export type EditableGuardian = {
  id: string;
  relationship: string;
  firstName: string;
  lastName: string;
  idNumber: string | null; // masked
  occupation: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
};

type GuardianForm = {
  key: string;
  id?: string;
  relationship: string;
  /** The relationship was set from the ID number, so a new ID may change it. */
  relAuto: boolean;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  idNumber: string; // a NEW number; blank keeps what's on file
  idOnFile: string | null;
  occupation: string;
  address: string;
};

function guardianForm(g?: EditableGuardian): GuardianForm {
  return {
    key: g?.id ?? `new-${Math.random().toString(36).slice(2)}`,
    id: g?.id,
    relationship: g?.relationship ?? "",
    relAuto: false,
    firstName: g?.firstName ?? "",
    lastName: g?.lastName ?? "",
    phone: g?.phone ?? "",
    email: g?.email ?? "",
    idNumber: "",
    idOnFile: g?.idNumber ?? null,
    occupation: g?.occupation ?? "",
    address: g?.address ?? "",
  };
}

export type EditableChild = {
  id: string;
  firstName: string;
  lastName: string;
  categoryId: string;
  enrollmentDate: string;
  exitDate: string | null;
  feeOverrideCents?: number | null;
  childIdNumber?: string | null;
  parentIdNumber?: string | null;
  allergies?: string | null;
  homeAddress?: string | null;
  emergencyContactName?: string | null;
  emergencyContactRelationship?: string | null;
  emergencyContactPhone?: string | null;
  guardians?: EditableGuardian[];
  parentName?: string;
  parentPhone?: string | null;
  parentEmail?: string | null;
};

type Preview = {
  repriced: number;
  cancelled: number;
  restored: number;
  feeChanged: boolean;
  oldFeeCents?: number;
  newFeeCents?: number;
};

const dateOnly = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

/** Lets the profile fill the form from "Read details" on a stored document. */
export type EditChildDetailsHandle = {
  fillFromScan: (people: ScannedPerson[], hint?: { guardianId: string | null }) => void;
};

type EditChildDetailsProps = {
  organizationId: string;
  child: EditableChild;
  canViewMoney: boolean;
  /** Class and start/leaving dates decide what's billed: office roles
   *  only, not teachers (the server enforces this too). */
  canChangeDates: boolean;
  currencyCode: string;
  /** notes: what a new SA ID number filled in or disagreed with. */
  onSaved: (notes?: string[]) => void;
};

export const EditChildDetails = forwardRef<EditChildDetailsHandle, EditChildDetailsProps>(function EditChildDetails(
  { organizationId, child, canViewMoney, canChangeDates, currencyCode, onSaved },
  ref
) {
  const [open, setOpen] = useState(false);
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [f, setF] = useState(() => initial(child));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ patch: Record<string, unknown>; result: Preview } | null>(null);
  const set = (patch: Partial<typeof f>) => setF((prev) => ({ ...prev, ...patch }));
  const editsGuardians = child.guardians !== undefined;
  const [guardians, setGuardians] = useState<GuardianForm[]>([]);
  const setGuardian = (key: string, patch: Partial<GuardianForm>) =>
    setGuardians((prev) => prev.map((g) => (g.key === key ? { ...g, ...patch } : g)));

  const billingId = pickBillingGuardianId(child.guardians ?? [], {
    parentName: child.parentName ?? "",
    parentPhone: child.parentPhone ?? null,
    parentEmail: child.parentEmail ?? null,
  });
  const noGuardiansYet = (child.guardians ?? []).length === 0;

  function initialGuardians(): GuardianForm[] {
    const list = child.guardians ?? [];
    // The fees & reminders parent first.
    const sorted = [...list].sort((a, b) => Number(b.id === billingId) - Number(a.id === billingId));
    return sorted.length > 0 ? sorted.map(guardianForm) : [guardianForm()];
  }

  function setGuardianId(g: GuardianForm, value: string) {
    const info = parseSaId(value);
    const patch: Partial<GuardianForm> = { idNumber: value };
    // A valid SA ID says mother or father, unless staff typed something
    // more specific (Grandmother, Legal guardian, ...).
    if (info && (isGenericRelationship(g.relationship) || g.relAuto)) {
      patch.relationship = relationshipForGender(info.gender);
      patch.relAuto = true;
    }
    setGuardian(g.key, patch);
  }

  /** What to send for each parent/guardian that changed; a string is an error. */
  function guardianChanges(): { g: GuardianForm; body: Record<string, unknown> }[] | string {
    const out: { g: GuardianForm; body: Record<string, unknown> }[] = [];
    for (const [i, g] of guardians.entries()) {
      const n = i + 1;
      const original = g.id ? child.guardians?.find((x) => x.id === g.id) : undefined;
      const typed = [g.firstName, g.lastName, g.phone, g.email, g.idNumber, g.occupation, g.address].some((v) => v.trim());
      if (!original && !typed) continue; // an empty new row
      if (!g.firstName.trim() || !g.lastName.trim()) return `Parent/guardian ${n}: please add a first name and surname.`;
      const body: Record<string, unknown> = {};
      const fields: [string, string, string | null | undefined][] = [
        ["relationship", g.relationship.trim() || "Parent", original?.relationship],
        ["firstName", g.firstName.trim(), original?.firstName],
        ["lastName", g.lastName.trim(), original?.lastName],
        ["phone", g.phone.trim(), original?.phone],
        ["email", g.email.trim(), original?.email],
        ["occupation", g.occupation.trim(), original?.occupation],
        ["address", g.address.trim(), original?.address],
      ];
      for (const [key, next, current] of fields) {
        if (next !== (current ?? "")) body[key] = next;
      }
      if (g.idNumber.trim()) body.idNumber = g.idNumber.trim();
      if (Object.keys(body).length > 0) out.push({ g, body });
    }
    return out;
  }

  // "Scan document": put what was read into the form (nothing is saved
  // until Save). The child's date of birth and gender come from the ID
  // number on save, as when it's typed. Each parent goes to the guardian
  // with the same relationship, else one still listed generically
  // ("Parent"), else a new row.
  const [scanNote, setScanNote] = useState<string | null>(null);
  // Scanned photos to keep as the child's documents, uploaded on Save
  // (after the guardians, so a parent's ID can be linked to them).
  const [pendingDocs, setPendingDocs] = useState<{ key: string; photo: ScannedPhoto; guardianKey?: string }[]>([]);
  // Ids of guardians created during this save, by form row key.
  const createdIds = useRef(new Map<string, string>());

  /** fresh: the form was just (re)opened, so start from what's on file. */
  function applyScan(
    people: ScannedPerson[],
    photo: ScannedPhoto | null,
    fresh = false,
    hint?: { guardianId: string | null }
  ) {
    const kid = people.find((p) => p.role === "child");
    if (kid) {
      setF((prev) => ({
        ...prev,
        ...(kid.firstName ? { firstName: kid.firstName } : {}),
        ...(kid.lastName ? { lastName: kid.lastName } : {}),
        ...(kid.idNumber ? { childIdNumber: kid.idNumber } : {}),
      }));
    }
    const list = [...(fresh ? initialGuardians() : guardians)];
    const keyByRole = new Map<string, string>();
    const taken = new Set<string>();
    const adults = people.filter((x) => x.role !== "child");
    for (const p of adults) {
      const rel = p.role === "mother" ? "Mother" : p.role === "father" ? "Father" : "";
      // A stored ID already linked to a parent: its one adult is that parent.
      const linked =
        hint?.guardianId && adults.length === 1 ? list.find((g) => g.id === hint.guardianId) : undefined;
      let row =
        linked ??
        list.find((g) => !taken.has(g.key) && rel && g.relationship.trim().toLowerCase() === rel.toLowerCase()) ??
        list.find((g) => !taken.has(g.key) && isGenericRelationship(g.relationship));
      if (!row) {
        row = guardianForm();
        list.push(row);
      }
      taken.add(row.key);
      keyByRole.set(p.role, row.key);
      list[list.indexOf(row)] = {
        ...row,
        ...(p.firstName ? { firstName: p.firstName } : {}),
        ...(p.lastName ? { lastName: p.lastName } : {}),
        ...(p.idNumber ? { idNumber: p.idNumber } : {}),
        ...(rel && isGenericRelationship(row.relationship) ? { relationship: rel, relAuto: true } : {}),
      };
    }
    // A parent's ID photo goes with that parent: the one just scanned, else
    // the guardian already marked Mother/Father.
    let guardianKey: string | undefined;
    if (photo?.role) {
      guardianKey =
        keyByRole.get(photo.role) ??
        list.find((g) => g.relationship.trim().toLowerCase() === photo.role)?.key ??
        (list.length === 1 ? list[0].key : undefined);
    }
    setGuardians(list);
    if (photo) {
      setPendingDocs((prev) => (fresh ? [] : prev).concat({ key: `${Date.now()}-${Math.random()}`, photo, guardianKey }));
    } else if (fresh) {
      setPendingDocs([]);
    }
    setScanNote(
      people.length > 0
        ? "Filled in from the scan. Check the details below, then Save changes."
        : "The photo will be kept when you Save changes."
    );
  }

  useImperativeHandle(ref, () => ({
    fillFromScan(people, hint) {
      if (!open) void openForm(); // resets the form synchronously, then the scan fills it
      applyScan(people, null, !open, hint);
    },
  }));

  /** Uploads the scanned photos; returns notes. Each one leaves the list once saved. */
  async function uploadPendingDocs(): Promise<string[]> {
    const notes: string[] = [];
    for (const doc of pendingDocs) {
      const row = doc.guardianKey ? guardians.find((g) => g.key === doc.guardianKey) : undefined;
      const guardianId = row ? (row.id ?? createdIds.current.get(row.key)) : undefined;
      const res = await fetch(`/api/organizations/${organizationId}/children/${child.id}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: doc.photo.type,
          guardianId: doc.photo.type === "GUARDIAN_ID" ? guardianId : undefined,
          fileName: doc.photo.fileName,
          file: doc.photo.dataUrl,
        }),
      }).catch(() => null);
      if (!res || !res.ok) {
        const data = res ? await res.json().catch(() => ({})) : {};
        throw new Error(`The ${documentLabel(doc.photo.type).toLowerCase()} photo wasn't saved: ${data.error ?? "please try again."}`);
      }
      setPendingDocs((prev) => prev.filter((d) => d.key !== doc.key));
      notes.push(`${documentLabel(doc.photo.type)}${row ? ` (${`${row.firstName} ${row.lastName}`.trim()})` : ""} saved to the child's documents.`);
    }
    return notes;
  }

  /** Saves the parents/guardians; returns any notes for the page. */
  async function saveGuardians(changes: { g: GuardianForm; body: Record<string, unknown> }[]): Promise<string[]> {
    const notes: string[] = [];
    for (const { g, body } of changes) {
      const base = `/api/organizations/${organizationId}/children/${child.id}/guardians`;
      const res = await fetch(g.id ? `${base}/${g.id}` : base, {
        method: g.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const firstIssue = data?.issues?.fieldErrors
          ? Object.entries(data.issues.fieldErrors as Record<string, string[]>)[0]
          : null;
        throw new Error(
          `${g.firstName.trim() || "Parent/guardian"}: ${firstIssue ? `${firstIssue[0]}: ${firstIssue[1][0]}` : data.error ?? "couldn't be saved. Please try again."}`
        );
      }
      // Saved: a retry after a later failure must not add this one twice.
      if (!g.id && data.guardian?.id) {
        setGuardian(g.key, { id: data.guardian.id });
        createdIds.current.set(g.key, data.guardian.id);
        // The child's very first parent becomes the fees & reminders contact.
        if (noGuardiansYet && g === guardians[0]) {
          const r = await fetch(`${base}/${data.guardian.id}/billing-contact`, { method: "POST" });
          if (!r.ok) {
            const d = await r.json().catch(() => ({}));
            notes.push(d.error ?? "Saved, but fees & reminders still go to the old contact. Use “Use for fees & reminders” on the profile.");
          }
        }
      }
      if (data.billingWarning) notes.push(data.billingWarning);
      const relationship = data.guardian?.relationship as string | undefined;
      if (relationship && relationship !== (body.relationship ?? g.relationship) && ["Mother", "Father"].includes(relationship)) {
        notes.push(`${g.firstName.trim()} is now marked as the ${relationship.toLowerCase()}, from their ID number.`);
      }
    }
    return notes;
  }

  function initial(c: EditableChild) {
    return {
      firstName: c.firstName,
      lastName: c.lastName,
      categoryId: c.categoryId,
      enrollmentDate: dateOnly(c.enrollmentDate),
      exitDate: dateOnly(c.exitDate),
      fee: c.feeOverrideCents != null ? String(c.feeOverrideCents / 100) : "",
      childIdNumber: "",
      parentIdNumber: "",
      allergies: c.allergies ?? "",
      homeAddress: c.homeAddress ?? "",
      ecName: c.emergencyContactName ?? "",
      ecRelationship: c.emergencyContactRelationship ?? "",
      ecPhone: c.emergencyContactPhone ?? "",
    };
  }

  async function openForm() {
    setF(initial(child));
    setGuardians(initialGuardians());
    setScanNote(null);
    setPendingDocs([]);
    createdIds.current.clear();
    setError(null);
    setPreview(null);
    setOpen(true);
    try {
      const res = await fetch(`/api/organizations/${organizationId}/categories`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setClasses(
          (data.categories as { id: string; name: string; archived: boolean }[]).filter(
            (c) => !c.archived || c.id === child.categoryId
          )
        );
      } else {
        setError(data.error ?? "Couldn't load your classes.");
      }
    } catch {
      setError("Couldn't load your classes — check your connection.");
    }
  }

  /** Only the fields that actually changed. */
  function buildPatch(): Record<string, unknown> | string {
    const p: Record<string, unknown> = {};
    if (!f.firstName.trim() || !f.lastName.trim()) return "The child's first name and surname can't be empty.";
    if (f.firstName.trim() !== child.firstName) p.firstName = f.firstName.trim();
    if (f.lastName.trim() !== child.lastName) p.lastName = f.lastName.trim();
    if (canChangeDates) {
      if (f.categoryId !== child.categoryId) p.categoryId = f.categoryId;
      if (!f.enrollmentDate) return "Please add a start date.";
      if (f.enrollmentDate !== dateOnly(child.enrollmentDate)) p.enrollmentDate = f.enrollmentDate;
      if (f.exitDate !== dateOnly(child.exitDate)) p.exitDate = f.exitDate || null;
      if (f.exitDate && f.exitDate < f.enrollmentDate) return "The leaving date can't be before the start date.";
    }
    if (canViewMoney) {
      const current = child.feeOverrideCents ?? null;
      let next: number | null = null;
      if (f.fee.trim()) {
        const rand = Number(f.fee.replace(/[^\d.]/g, ""));
        if (Number.isNaN(rand) || rand < 0) return "The fee must be an amount in rand, e.g. 1500 — or leave it blank to use the class fee.";
        next = Math.round(rand * 100);
      }
      if (next !== current) p.feeOverrideCents = next;
    }
    // Care details: "" clears a field on the server.
    const care: [string, string, string | null | undefined][] = [
      ["allergies", f.allergies, child.allergies],
      ["homeAddress", f.homeAddress, child.homeAddress],
      ["emergencyContactName", f.ecName, child.emergencyContactName],
      ["emergencyContactRelationship", f.ecRelationship, child.emergencyContactRelationship],
      ["emergencyContactPhone", f.ecPhone, child.emergencyContactPhone],
    ];
    for (const [key, next, current] of care) {
      if (next.trim() !== (current ?? "")) p[key] = next.trim();
    }
    if (f.childIdNumber.trim()) p.childIdNumber = f.childIdNumber.trim();
    if (f.parentIdNumber.trim()) p.parentIdNumber = f.parentIdNumber.trim();
    return p;
  }

  async function send(patch: Record<string, unknown>, previewOnly: boolean) {
    const res = await fetch(
      `/api/organizations/${organizationId}/children/${child.id}${previewOnly ? "?preview=1" : ""}`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const firstIssue = data?.issues?.fieldErrors
        ? Object.entries(data.issues.fieldErrors as Record<string, string[]>)[0]
        : null;
      throw new Error(firstIssue ? `${firstIssue[0]}: ${firstIssue[1][0]}` : data.error ?? "Those changes couldn't be saved. Please try again.");
    }
    return data as { idNotes?: string[] };
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const patch = buildPatch();
    if (typeof patch === "string") {
      setError(patch);
      return;
    }
    const gChanges = guardianChanges();
    if (typeof gChanges === "string") {
      setError(gChanges);
      return;
    }
    if (Object.keys(patch).length === 0 && gChanges.length === 0 && pendingDocs.length === 0) {
      setOpen(false);
      return;
    }
    setSaving(true);
    try {
      if (Object.keys(patch).length === 0) {
        const notes = [...(await saveGuardians(gChanges)), ...(await uploadPendingDocs())];
        setOpen(false);
        onSaved(notes);
        return;
      }
      const affectsFees = ["categoryId", "enrollmentDate", "exitDate", "feeOverrideCents"].some((k) => k in patch);
      if (affectsFees) {
        const { preview: result } = (await send(patch, true)) as { preview: Preview };
        if (result.repriced + result.cancelled + result.restored > 0) {
          setPreview({ patch, result });
          return;
        }
      }
      const notes = await saveAll(patch);
      setOpen(false);
      onSaved(notes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Those changes couldn't be saved.");
    } finally {
      setSaving(false);
    }
  }

  // Parents first, so a new parent ID number on the child record can mark
  // the right one as mother/father; then the child.
  async function saveAll(patch: Record<string, unknown>): Promise<string[]> {
    const gChanges = guardianChanges();
    const notes = typeof gChanges === "string" ? [] : await saveGuardians(gChanges);
    const saved = await send(patch, false);
    return [...notes, ...(saved.idNotes ?? []), ...(await uploadPendingDocs())];
  }

  async function confirmSave() {
    if (!preview) return;
    setSaving(true);
    setError(null);
    try {
      const notes = await saveAll(preview.patch);
      setPreview(null);
      setOpen(false);
      onSaved(notes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Those changes couldn't be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={openForm}>
          Edit details
        </Button>
        {editsGuardians && (
          <DocumentScanner
            onApply={(people, photo) => {
              void openForm(); // resets the form synchronously, then the scan fills it
              applyScan(people, photo, true);
            }}
          />
        )}
      </div>
    );
  }

  const money = (c?: number) => (c === undefined ? "" : formatCents(c, currencyCode));

  return (
    <Card as="div" className="mb-6 w-full p-5">
      {preview ? (
        <div className="flex flex-col gap-3">
          <h2 className="font-display text-base font-semibold text-foreground">Check the fee changes</h2>
          <ul className="list-disc pl-5 text-sm text-foreground">
            {preview.result.repriced > 0 && (
              <li>
                {preview.result.repriced} unpaid monthly charge{preview.result.repriced === 1 ? "" : "s"} from this
                month on will change
                {preview.result.oldFeeCents !== undefined && preview.result.newFeeCents !== undefined
                  ? ` from ${money(preview.result.oldFeeCents)} to ${money(preview.result.newFeeCents)}`
                  : " to the new class fee"}
                .
              </li>
            )}
            {preview.result.cancelled > 0 && (
              <li>
                {preview.result.cancelled} unpaid month{preview.result.cancelled === 1 ? "" : "s"} outside the new
                dates will be cancelled.
              </li>
            )}
            {preview.result.restored > 0 && (
              <li>
                {preview.result.restored} cancelled month{preview.result.restored === 1 ? "" : "s"} inside the new
                dates will be charged again.
              </li>
            )}
          </ul>
          <p className="text-xs text-muted-foreground">
            Paid and part-paid months, earlier months, registration and event charges are never changed.
          </p>
          {error && <p className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={confirmSave} disabled={saving}>
              {saving ? "Saving…" : "Yes, save these changes"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setPreview(null)} disabled={saving}>
              Back
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={save} className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-foreground">Edit details</h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-11 px-2 text-sm text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
          </div>

          {editsGuardians && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm text-muted-foreground">
              <DocumentScanner onApply={(people, photo) => applyScan(people, photo)} />
              <span>Photograph a birth certificate or ID to fill in the names and ID numbers.</span>
            </div>
          )}
          {scanNote && <p className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm text-success">{scanNote}</p>}
          {pendingDocs.length > 0 && (
            <div className="rounded-lg border border-border p-3 text-sm">
              <p className="font-medium text-foreground">Photos to keep (saved with your changes)</p>
              <ul className="mt-1 flex flex-col gap-1">
                {pendingDocs.map((d) => {
                  const row = d.guardianKey ? guardians.find((g) => g.key === d.guardianKey) : undefined;
                  const who = row ? `${row.firstName} ${row.lastName}`.trim() || "parent/guardian" : "";
                  return (
                    <li key={d.key} className="flex items-center justify-between gap-2 text-muted-foreground">
                      <span>
                        {documentLabel(d.photo.type)}
                        {who ? ` — ${who}` : ""}
                      </span>
                      <button
                        type="button"
                        className="min-h-11 px-2 text-sm underline"
                        onClick={() => setPendingDocs((prev) => prev.filter((x) => x.key !== d.key))}
                      >
                        Don&apos;t keep
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="First name" id="ed-first">
              <Input id="ed-first" value={f.firstName} onChange={(e) => set({ firstName: e.target.value })} />
            </Field>
            <Field label="Surname" id="ed-last">
              <Input id="ed-last" value={f.lastName} onChange={(e) => set({ lastName: e.target.value })} />
            </Field>
            {canChangeDates && (
              <Field label="Class" id="ed-class">
                <Select id="ed-class" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                  {classes.length === 0 && <option value={child.categoryId}>Loading…</option>}
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {canViewMoney && (
              <Field label="Own monthly fee (R) — blank uses the class fee" id="ed-fee">
                <Input
                  id="ed-fee"
                  inputMode="decimal"
                  placeholder="Class fee"
                  value={f.fee}
                  onChange={(e) => set({ fee: e.target.value })}
                />
              </Field>
            )}
            {canChangeDates && (
              <>
                <Field label="Start date" id="ed-start">
                  <Input
                    id="ed-start"
                    type="date"
                    value={f.enrollmentDate}
                    onChange={(e) => set({ enrollmentDate: e.target.value })}
                  />
                </Field>
                <Field label="Leaving date (blank if still here)" id="ed-exit">
                  <div className="flex gap-2">
                    <Input
                      id="ed-exit"
                      type="date"
                      value={f.exitDate}
                      onChange={(e) => set({ exitDate: e.target.value })}
                    />
                    {f.exitDate && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => set({ exitDate: "" })}>
                        Clear
                      </Button>
                    )}
                  </div>
                </Field>
              </>
            )}
            <Field label="Child's ID / birth certificate number" id="ed-cid">
              <Input
                id="ed-cid"
                autoComplete="off"
                placeholder={child.childIdNumber ? `On file: ${child.childIdNumber}` : "Not on file"}
                value={f.childIdNumber}
                onChange={(e) => set({ childIdNumber: e.target.value })}
              />
              <SaIdHint value={f.childIdNumber} note="fills in date of birth and gender if they're blank" />
            </Field>
            {!editsGuardians && (
            <Field label="Parent's ID number" id="ed-pid">
              <Input
                id="ed-pid"
                autoComplete="off"
                placeholder={child.parentIdNumber ? `On file: ${child.parentIdNumber}` : "Not on file"}
                value={f.parentIdNumber}
                onChange={(e) => set({ parentIdNumber: e.target.value })}
              />
              <SaIdHint value={f.parentIdNumber} note="a parent listed only as “Parent” becomes the mother or father" />
            </Field>
            )}
          </div>
          {editsGuardians &&
            guardians.map((g, i) => (
              <fieldset key={g.key} className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                <legend className="font-display mb-2 text-sm font-semibold text-foreground">
                  Parent / guardian {i + 1}
                  {(g.id ? g.id === billingId : noGuardiansYet && i === 0) && (
                    <span className="font-normal text-muted-foreground"> (fees &amp; reminders)</span>
                  )}
                </legend>
                <Field label="First name" id={`ed-g${i}-first`}>
                  <Input
                    id={`ed-g${i}-first`}
                    value={g.firstName}
                    onChange={(e) => setGuardian(g.key, { firstName: e.target.value })}
                  />
                </Field>
                <Field label="Surname" id={`ed-g${i}-last`}>
                  <Input
                    id={`ed-g${i}-last`}
                    value={g.lastName}
                    onChange={(e) => setGuardian(g.key, { lastName: e.target.value })}
                  />
                </Field>
                <Field label="Relationship" id={`ed-g${i}-rel`}>
                  <Input
                    id={`ed-g${i}-rel`}
                    value={g.relationship}
                    placeholder="Mother, Father, Grandmother…"
                    onChange={(e) => setGuardian(g.key, { relationship: e.target.value, relAuto: false })}
                  />
                </Field>
                <Field label="Phone" id={`ed-g${i}-phone`}>
                  <Input
                    id={`ed-g${i}-phone`}
                    type="tel"
                    inputMode="tel"
                    placeholder="082 123 4567"
                    value={g.phone}
                    onChange={(e) => setGuardian(g.key, { phone: e.target.value })}
                  />
                </Field>
                <Field label="Email" id={`ed-g${i}-email`}>
                  <Input
                    id={`ed-g${i}-email`}
                    type="email"
                    value={g.email}
                    onChange={(e) => setGuardian(g.key, { email: e.target.value })}
                  />
                </Field>
                <Field label="ID number" id={`ed-g${i}-id`}>
                  <Input
                    id={`ed-g${i}-id`}
                    autoComplete="off"
                    placeholder={g.idOnFile ? `On file: ${g.idOnFile}` : "Not on file"}
                    value={g.idNumber}
                    onChange={(e) => setGuardianId(g, e.target.value)}
                  />
                  <SaIdHint value={g.idNumber} />
                </Field>
                <Field label="Occupation / where they work" id={`ed-g${i}-occ`}>
                  <Input
                    id={`ed-g${i}-occ`}
                    value={g.occupation}
                    onChange={(e) => setGuardian(g.key, { occupation: e.target.value })}
                  />
                </Field>
                <Field label="Address (only if different from the child's)" id={`ed-g${i}-addr`}>
                  <Input
                    id={`ed-g${i}-addr`}
                    value={g.address}
                    onChange={(e) => setGuardian(g.key, { address: e.target.value })}
                  />
                </Field>
              </fieldset>
            ))}
          {editsGuardians && guardians.length < 2 && (
            <div>
              <Button type="button" variant="secondary" size="sm" onClick={() => setGuardians((prev) => [...prev, guardianForm()])}>
                Add another parent/guardian
              </Button>
            </div>
          )}

          <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Home address" id="ed-addr">
                <Input
                  id="ed-addr"
                  autoComplete="street-address"
                  placeholder="Street, suburb, town"
                  value={f.homeAddress}
                  onChange={(e) => set({ homeAddress: e.target.value })}
                />
              </Field>
            </div>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <Label htmlFor="ed-allergies">Allergies</Label>
              <textarea
                id="ed-allergies"
                rows={2}
                value={f.allergies}
                placeholder="Leave blank if none."
                onChange={(e) => set({ allergies: e.target.value })}
                className="w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </div>
            <Field label="Emergency contact name" id="ed-ecname">
              <Input id="ed-ecname" value={f.ecName} onChange={(e) => set({ ecName: e.target.value })} />
            </Field>
            <Field label="Emergency contact relationship" id="ed-ecrel">
              <Input id="ed-ecrel" value={f.ecRelationship} onChange={(e) => set({ ecRelationship: e.target.value })} />
            </Field>
            <Field label="Emergency contact phone" id="ed-ecphone">
              <Input
                id="ed-ecphone"
                type="tel"
                inputMode="tel"
                value={f.ecPhone}
                onChange={(e) => set({ ecPhone: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">
            The emergency contact must be someone other than the child&apos;s parents/guardians.
            Leave the ID fields blank to keep what&apos;s on file, or type a new number to replace it. Changes show
            on both Centre Management and Accounting.
            {editsGuardians
              ? " Statements, fee reminders and absence emails go to the parent marked “fees & reminders”."
              : " Parent contact details are edited under the guardians on the child's Centre profile."}
          </p>

          {error && <p className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving}>
              {saving ? "Checking…" : "Save changes"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
});

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
