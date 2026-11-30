"use client";

// "Link to a parent" on a parent/guardian ID that's on file but not
// attached to a parent (Dylan, 30 Nov 2026): typically the parent uploaded
// their ID before the guardians were added from the birth certificate, so
// each guardian showed "Missing" although the ID was already there.
//
// One tap reads the ID on this device and suggests whose it is: the ID
// number's last 4 digits matching a guardian's, else the name or surname
// (lib/ocr/bulkMatch.ts). Staff confirm with one more tap, or pick the
// parent themselves. If that parent has no ID number yet, the one read is
// filled in too. Nothing changes until "Link" is tapped.
import { useState } from "react";
import { Button, Select } from "@/components/ui";
import { matchScore } from "@/lib/ocr/bulkMatch";
import { photoToCanvas, readPeople } from "@/lib/ocr/readDocument";
import type { ScannedPerson } from "@/lib/ocr/documentFields";
import { parseSaId } from "@/lib/saId";

export type LinkableGuardian = {
  id: string;
  firstName: string;
  lastName: string;
  /** Masked ID number, or null when not on file. */
  idNumber?: string | null;
  /** Already has an ID document linked. */
  hasIdDocument: boolean;
};

type Suggestion = { guardianId: string; reason: string; person: ScannedPerson };

export function LinkIdToParent({
  base,
  childId,
  documentId,
  isPdf,
  guardians,
  onLinked,
}: {
  base: string;
  childId: string;
  documentId: string;
  isPdf: boolean;
  guardians: LinkableGuardian[];
  onLinked: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [readNote, setReadNote] = useState<string | null>(null);
  // Manual choice: a parent still missing an ID first.
  const ordered = [...guardians].sort((a, b) => Number(a.hasIdDocument) - Number(b.hasIdDocument));
  const [chosen, setChosen] = useState(ordered[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);

  const name = (id: string) => {
    const g = guardians.find((x) => x.id === id);
    return g ? `${g.firstName} ${g.lastName}`.trim() : "this parent";
  };

  async function start() {
    setOpen(true);
    setError(null);
    setSuggestion(null);
    setReadNote(null);
    if (isPdf || guardians.length === 0) return; // PDFs can't be read yet: choose by hand
    setStatus("Reading the ID to see whose it is…");
    try {
      const res = await fetch(`${base}/documents/${documentId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { people } = await readPeople(await photoToCanvas(await res.blob()), setStatus);
      const person = people.find((p) => p.role !== "child") ?? people[0];
      if (!person) {
        setReadNote("No name or ID number could be read from this ID, so choose the parent below.");
        return;
      }
      const scored = guardians
        .map((g) => ({
          g,
          score: matchScore(person, { id: g.id, firstName: g.firstName, lastName: g.lastName, childIdNumber: g.idNumber ?? null }),
          idMatch: Boolean(
            g.idNumber && person.idNumber && person.idNumber.endsWith(g.idNumber.replace(/[^\d]/g, "").slice(-4))
          ),
        }))
        .sort((a, b) => b.score - a.score);
      const best = scored[0];
      // A surname alone (2) is enough, but not when two parents tie.
      if (best && best.score >= 2 && (scored.length < 2 || scored[1].score < best.score)) {
        const reason = best.idMatch
          ? "the ID number matches"
          : best.score >= 4
            ? "the name matches"
            : "the surname matches";
        setSuggestion({ guardianId: best.g.id, reason, person });
        setChosen(best.g.id);
      } else {
        const who = `${person.firstName} ${person.lastName}`.trim();
        setReadNote(`${who ? `The ID says ${who}, but` : "The ID was read, but"} it doesn't clearly match a parent on file, so choose below.`);
      }
    } catch {
      setReadNote("The ID couldn't be read on this device, so choose the parent below.");
    } finally {
      setStatus(null);
    }
  }

  async function link(guardianId: string, person: ScannedPerson | null) {
    setStatus("Linking…");
    setError(null);
    try {
      const res = await fetch(`${base}/children/${childId}/documents/${documentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guardianId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "The ID couldn't be linked. Please try again.");
      // Fill in that parent's ID number if it's still empty.
      const g = guardians.find((x) => x.id === guardianId);
      if (person && g && !g.idNumber && parseSaId(person.idNumber)) {
        await fetch(`${base}/children/${childId}/guardians/${guardianId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idNumber: person.idNumber }),
        }).catch(() => undefined);
      }
      setOpen(false);
      onLinked();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The ID couldn't be linked.");
    } finally {
      setStatus(null);
    }
  }

  if (!open) {
    return (
      <button type="button" className="text-brand underline" onClick={start}>
        Link to a parent
      </button>
    );
  }

  return (
    <div className="mt-2 flex w-full flex-col gap-2 rounded-lg border border-border p-3 text-sm text-foreground">
      {status && <p className="text-muted-foreground">{status}</p>}
      {suggestion && !status && (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            This looks like <strong>{name(suggestion.guardianId)}</strong>&apos;s ID ({suggestion.reason}).
          </span>
          <Button type="button" size="sm" onClick={() => link(suggestion.guardianId, suggestion.person)}>
            Link to {name(suggestion.guardianId)}
          </Button>
        </div>
      )}
      {readNote && !status && <p className="text-muted-foreground">{readNote}</p>}
      {!status && guardians.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">{suggestion ? "Or choose:" : "Whose ID is this?"}</span>
          <Select value={chosen} onChange={(e) => setChosen(e.target.value)} aria-label="Whose ID is this">
            {ordered.map((g) => (
              <option key={g.id} value={g.id}>
                {`${g.firstName} ${g.lastName}`.trim()}
                {g.hasIdDocument ? " (already has an ID)" : ""}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => link(chosen, suggestion && suggestion.guardianId === chosen ? suggestion.person : null)}
          >
            Link
          </Button>
        </div>
      )}
      {guardians.length === 0 && <p className="text-muted-foreground">Add the parents on the profile first.</p>}
      {error && <p className="text-danger">{error}</p>}
      <div>
        <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
