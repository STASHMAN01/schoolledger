"use client";

// "Scan document" (Dylan, 30 Nov 2026): photograph a birth certificate or
// an ID (copies are fine) and the names and ID numbers fill themselves in.
// Used on the child's Centre profile (Edit details) and the parent online
// form.
//
// One photo does both jobs (Dylan, 30 Nov 2026: "I want to keep every
// single image ... and I want the useful information to fill in the form"):
//   - the text is read on this device (src/lib/ocr/) and the people found
//     are shown for checking before they fill the form;
//   - the photo itself is handed back to be kept as the child's document
//     (birth certificate, a parent's ID, ...), chosen here. Even a photo
//     nothing could be read from can still be kept.
// Nothing is guessed: what can't be read is left empty for typing.
import { useRef, useState } from "react";
import { Button, Input, Label } from "@/components/ui";
import { parseScannedDocument, type ScannedPerson } from "@/lib/ocr/documentFields";
import { documentPhotoDataUrl, photoToCanvas, readBarcode, readText, rotateCanvas } from "@/lib/ocr/readDocument";
import { describeSaId, parseSaId } from "@/lib/saId";
import { DOCUMENT_TYPES } from "@/lib/documents";

const ROLE_LABELS: Record<ScannedPerson["role"], string> = {
  child: "Child",
  mother: "Mother",
  father: "Father",
  parent: "Parent",
};

type Found = ScannedPerson & { use: boolean };

/** The scanned photo, to keep as one of the child's documents. */
export type ScannedPhoto = {
  dataUrl: string;
  fileName: string;
  /** A DOCUMENT_TYPES key, e.g. BIRTH_CERTIFICATE or GUARDIAN_ID. */
  type: string;
  /** For a parent's ID: whose it is. */
  role?: "mother" | "father" | "parent";
};

export function DocumentScanner({
  onApply,
  buttonLabel = "Scan document",
  size = "sm",
  variant = "secondary",
  source,
}: {
  /** The people the person confirmed (already corrected by them), and the photo to keep (null if they chose not to). */
  onApply: (people: ScannedPerson[], photo: ScannedPhoto | null) => void;
  buttonLabel?: string;
  size?: "sm" | "md";
  variant?: "secondary" | "ghost";
  /**
   * Read a document already on file instead of taking a photo ("Read
   * details" on a stored birth certificate/ID). Its photo is already kept,
   * so the "keep this photo" choice isn't offered.
   */
  source?: () => Promise<Blob>;
}) {
  const keepOffered = !source;
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Everything read off the photo, shown when nothing could be matched.
  const [readLines, setReadLines] = useState<string[]>([]);
  // Set when the scanner itself failed (not "nothing found"), with the reason.
  const [scanFailed, setScanFailed] = useState<string | null>(null);
  // The photo to keep, and what it is.
  const [photo, setPhoto] = useState<{ dataUrl: string; fileName: string } | null>(null);
  const [keepAs, setKeepAs] = useState("BIRTH_CERTIFICATE");
  const [whose, setWhose] = useState<"mother" | "father" | "parent">("mother");

  const open = status !== null || found !== null || error !== null;

  function close() {
    setStatus(null);
    setFound(null);
    setError(null);
    setScanFailed(null);
    setReadLines([]);
    setPhoto(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function scan(file: File | undefined) {
    if (!file) return;
    setFound(null);
    setError(null);
    setScanFailed(null);
    setReadLines([]);
    setPhoto(null);
    const fileName = file.name || "scan.jpg";
    try {
      setStatus("Getting the scanner ready…");
      const kept = documentPhotoDataUrl(file).then((dataUrl) => setPhoto({ dataUrl, fileName: fileName.replace(/\.[^.]+$/, "") + ".jpg" }));
      const canvas = await photoToCanvas(file);
      const barcode = await readBarcode(canvas);
      setStatus("Reading the document…");
      let lines = await readText(canvas);
      let people = parseScannedDocument(lines.map((l) => l.text), barcode);
      // Nothing found: the photo may be sideways or upside down. Try it
      // turned, and keep the first turn that finds someone (else the turn
      // that read the most text, to show what was read).
      for (const degrees of [90, 270, 180] as const) {
        if (people.length > 0) break;
        setStatus("Nothing found yet — trying the photo turned around…");
        const turnedLines = await readText(rotateCanvas(canvas, degrees));
        const turnedPeople = parseScannedDocument(turnedLines.map((l) => l.text), barcode);
        if (turnedPeople.length > 0 || turnedLines.length > lines.length) {
          lines = turnedLines;
          people = turnedPeople;
        }
      }
      setReadLines(lines.map((l) => l.text));
      await kept.catch(() => undefined);
      setStatus(null);
      // Best guess of what the photo is: with a child on it, a birth
      // certificate; with one adult, that parent's ID.
      const adults = people.filter((p) => p.role !== "child");
      if (!people.some((p) => p.role === "child") && adults.length === 1) {
        setKeepAs("GUARDIAN_ID");
        setWhose(adults[0].role as "mother" | "father" | "parent");
      } else {
        setKeepAs("BIRTH_CERTIFICATE");
      }
      setFound(people.map((p) => ({ ...p, use: true })));
    } catch (err) {
      setStatus(null);
      setScanFailed(err instanceof Error ? err.message : String(err));
      // The text couldn't be read, but the photo can still be kept.
      try {
        const dataUrl = await documentPhotoDataUrl(file);
        setPhoto({ dataUrl, fileName });
        setFound([]);
      } catch {
        setError("That photo couldn't be opened. Please try another one.");
      }
    }
  }

  async function pick() {
    if (!source) {
      inputRef.current?.click();
      return;
    }
    setStatus("Opening the document…");
    try {
      const blob = await source();
      await scan(new File([blob], "document.jpg", { type: blob.type || "image/jpeg" }));
    } catch {
      setStatus(null);
      setError("That document couldn't be opened. Please try again.");
    }
  }

  function edit(i: number, patch: Partial<Found>) {
    setFound((prev) => prev && prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  }

  function apply() {
    if (!found) return;
    const keptPhoto: ScannedPhoto | null =
      keepOffered && photo && keepAs
        ? { ...photo, type: keepAs, ...(keepAs === "GUARDIAN_ID" ? { role: whose } : {}) }
        : null;
    onApply(
      found
        .filter((p) => p.use)
        .map((p) => {
          // A corrected ID number re-derives date of birth and sex.
          const info = parseSaId(p.idNumber);
          return {
            role: p.role,
            firstName: p.firstName.trim(),
            lastName: p.lastName.trim(),
            idNumber: p.idNumber.replace(/\s/g, ""),
            dateOfBirth: info?.dateOfBirth ?? p.dateOfBirth,
            sex: info?.gender ?? p.sex,
          };
        }),
      keptPhoto
    );
    close();
  }

  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={pick} disabled={status !== null}>
        {buttonLabel}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => scan(e.target.files?.[0])}
      />
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={source ? "Read details" : "Scan document"}
        >
          <div className="flex max-h-[90vh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-xl bg-surface p-5 shadow-xl">
            <h2 className="font-display text-base font-semibold text-foreground">{source ? "Read details" : "Scan document"}</h2>

            {status && <p className="text-sm text-muted-foreground">{status} This can take a few seconds.</p>}

            {error && (
              <>
                <p className="text-sm text-danger">{error}</p>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={close}>
                    Close
                  </Button>
                  {keepOffered && (
                    <Button type="button" onClick={pick}>
                      Try another photo
                    </Button>
                  )}
                </div>
              </>
            )}

            {found && found.length === 0 && scanFailed && (
              <div className="text-sm">
                <p className="text-danger">
                  The scanner couldn&apos;t start on this device, so nothing was read.
                  {keepOffered ? " You can still keep the photo and type the details in." : ""}
                </p>
                <p className="mt-1 break-words text-xs text-muted-foreground">Reason: {scanFailed}</p>
              </div>
            )}
            {found && found.length === 0 && !scanFailed && (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-muted-foreground">
                  {readLines.length === 0
                    ? "No text could be read from this photo (for a better read: page flat, good light, filling the screen)."
                    : "Some text was read, but no names or ID numbers could be matched."}
                  {keepOffered ? " You can still keep the photo, or try another one." : ""}
                </p>
                {readLines.length > 0 && (
                  <details className="rounded-lg border border-border p-2 text-xs">
                    <summary className="cursor-pointer text-brand">What the scanner read ({readLines.length} lines)</summary>
                    <ol className="mt-2 flex max-h-60 flex-col gap-0.5 overflow-y-auto text-foreground">
                      {readLines.map((l, i) => (
                        <li key={i} className="break-words">
                          {l}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </div>
            )}

            {found && found.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Check the spelling and fix anything that&apos;s wrong, then fill in the form.
              </p>
            )}

            {found && (
              <>
                {found.map((p, i) => {
                  const info = parseSaId(p.idNumber);
                  return (
                    <fieldset key={i} className="flex flex-col gap-2 rounded-lg border border-border p-3">
                      <label className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <input type="checkbox" checked={p.use} onChange={(e) => edit(i, { use: e.target.checked })} />
                        {ROLE_LABELS[p.role]}
                      </label>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <Label htmlFor={`scan-${i}-first`}>First names</Label>
                          <Input
                            id={`scan-${i}-first`}
                            value={p.firstName}
                            placeholder="Not read"
                            onChange={(e) => edit(i, { firstName: e.target.value })}
                          />
                        </div>
                        <div>
                          <Label htmlFor={`scan-${i}-last`}>Surname</Label>
                          <Input
                            id={`scan-${i}-last`}
                            value={p.lastName}
                            placeholder="Not read"
                            onChange={(e) => edit(i, { lastName: e.target.value })}
                          />
                        </div>
                      </div>
                      <div>
                        <Label htmlFor={`scan-${i}-id`}>ID number</Label>
                        <Input
                          id={`scan-${i}-id`}
                          value={p.idNumber}
                          placeholder="Not read"
                          inputMode="numeric"
                          autoComplete="off"
                          onChange={(e) => edit(i, { idNumber: e.target.value })}
                        />
                        {info ? (
                          <p className="mt-1 text-xs text-success">{describeSaId(info)}</p>
                        ) : (
                          p.idNumber.trim() && (
                            <p className="mt-1 text-xs text-danger">This isn&apos;t a valid SA ID number — please check it.</p>
                          )
                        )}
                      </div>
                    </fieldset>
                  );
                })}
                {keepOffered && (
                <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                  <Label htmlFor="scan-keep">Keep this photo as</Label>
                  <select
                    id="scan-keep"
                    value={keepAs}
                    onChange={(e) => setKeepAs(e.target.value)}
                    className="min-h-11 w-full rounded-lg border border-border-strong bg-surface px-3 text-sm text-foreground"
                  >
                    {DOCUMENT_TYPES.map((d) => (
                      <option key={d.type} value={d.type}>
                        {d.label}
                      </option>
                    ))}
                    <option value="">Don&apos;t keep the photo</option>
                  </select>
                  {keepAs === "GUARDIAN_ID" && (
                    <select
                      aria-label="Whose ID"
                      value={whose}
                      onChange={(e) => setWhose(e.target.value as "mother" | "father" | "parent")}
                      className="min-h-11 w-full rounded-lg border border-border-strong bg-surface px-3 text-sm text-foreground"
                    >
                      <option value="mother">The mother&apos;s ID</option>
                      <option value="father">The father&apos;s ID</option>
                      <option value="parent">Another parent/guardian&apos;s ID</option>
                    </select>
                  )}
                  {!photo && <p className="text-xs text-muted-foreground">Preparing the photo…</p>}
                </div>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={close}>
                    Cancel
                  </Button>
                  {keepOffered && (
                    <Button type="button" variant="secondary" onClick={pick}>
                      Scan again
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={apply}
                    disabled={found.some((p) => p.use) ? false : !(keepOffered && photo && keepAs)}
                  >
                    {found.some((p) => p.use) || !keepOffered ? "Fill in the form" : "Keep the photo"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
