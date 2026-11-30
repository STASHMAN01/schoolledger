"use client";

// "Scan document" (Dylan, 30 Nov 2026): photograph a birth certificate or
// an ID (copies are fine) and the names and ID numbers fill themselves in.
// Used on the child's Centre profile (Edit details) and the parent online
// form.
//
// The photo is read on this device (src/lib/ocr/) and is not uploaded or
// kept by the scanner; only the details the person confirms here go into
// the form, which they still check and save as usual. Nothing is guessed:
// what can't be read is left empty for typing.
import { useRef, useState } from "react";
import { Button, Input, Label } from "@/components/ui";
import { parseScannedDocument, type ScannedPerson } from "@/lib/ocr/documentFields";
import { photoToCanvas, readBarcode, readText } from "@/lib/ocr/readDocument";
import { describeSaId, parseSaId } from "@/lib/saId";

const ROLE_LABELS: Record<ScannedPerson["role"], string> = {
  child: "Child",
  mother: "Mother",
  father: "Father",
  parent: "Parent",
};

type Found = ScannedPerson & { use: boolean };

export function DocumentScanner({
  onApply,
  buttonLabel = "Scan document",
  size = "sm",
}: {
  /** The people the person confirmed, already corrected by them. */
  onApply: (people: ScannedPerson[]) => void;
  buttonLabel?: string;
  size?: "sm" | "md";
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = status !== null || found !== null || error !== null;

  function close() {
    setStatus(null);
    setFound(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function scan(file: File | undefined) {
    if (!file) return;
    setFound(null);
    setError(null);
    try {
      setStatus("Getting the scanner ready…");
      const canvas = await photoToCanvas(file);
      const barcode = await readBarcode(canvas);
      setStatus("Reading the document…");
      const lines = await readText(canvas);
      const people = parseScannedDocument(lines.map((l) => l.text), barcode);
      setStatus(null);
      if (people.length === 0) {
        setError(
          "No names or ID numbers could be read from that photo. Try again with the page flat, in good light, filling the screen, and not blurry."
        );
        return;
      }
      setFound(people.map((p) => ({ ...p, use: true })));
    } catch {
      setStatus(null);
      setError("The scanner couldn't read that photo. Check your connection and try again.");
    }
  }

  function edit(i: number, patch: Partial<Found>) {
    setFound((prev) => prev && prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  }

  function apply() {
    if (!found) return;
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
        })
    );
    close();
  }

  return (
    <>
      <Button type="button" variant="secondary" size={size} onClick={() => inputRef.current?.click()}>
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
          aria-label="Scan document"
        >
          <div className="flex max-h-[90vh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-xl bg-surface p-5 shadow-xl">
            <h2 className="font-display text-base font-semibold text-foreground">Scan document</h2>

            {status && <p className="text-sm text-muted-foreground">{status} This can take a few seconds.</p>}

            {error && (
              <>
                <p className="text-sm text-danger">{error}</p>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={close}>
                    Close
                  </Button>
                  <Button type="button" onClick={() => inputRef.current?.click()}>
                    Try another photo
                  </Button>
                </div>
              </>
            )}

            {found && (
              <>
                <p className="text-sm text-muted-foreground">
                  Check the spelling and fix anything that&apos;s wrong, then fill in the form.
                </p>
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
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={close}>
                    Cancel
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => inputRef.current?.click()}>
                    Scan again
                  </Button>
                  <Button type="button" onClick={apply} disabled={!found.some((p) => p.use)}>
                    Fill in the form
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
