"use client";

// OCR test page (Dylan, 30 Nov 2026; docs/PLAN.md "Document scanning").
// Before building a real "Scan document" button, see how well the free,
// on-device reader handles the PHOTOCOPIES schools actually have: birth
// certificates, green ID books, smart ID cards.
//
// Everything happens in this browser tab: the photo is never uploaded or
// saved, and nothing is logged. The scanner (PaddleOCR, open source) is
// served by Crechely itself and kept on the device after the first use
// (src/lib/ocr/assets.ts). Platform admins only (the /platform layout checks).
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Label, PageHeader } from "@/components/ui";
import { loadScanner, scannerIsDownloaded } from "@/lib/ocr/assets";
import {
  findSaIdNumbers,
  labelledFields,
  parseSmartIdBarcode,
  type FoundIdNumber,
  type LabelledField,
  type SmartIdBarcode,
} from "@/lib/ocr/documentFields";
import { describeSaId } from "@/lib/saId";

type Line = { text: string; confidence: number };

type Result = {
  lines: Line[];
  seconds: number;
  barcode: { raw: string; parsed: SmartIdBarcode | null } | null;
  idNumbers: FoundIdNumber[];
  fields: Partial<Record<LabelledField, string>>;
};

const FIELD_LABELS: Record<LabelledField, string> = {
  surname: "Surname",
  forenames: "First names",
  dateOfBirth: "Date of birth",
  sex: "Sex",
  placeOfBirth: "Place of birth",
};

// Long side in pixels. Phone photos are ~4000px; this keeps reading quick
// while staying sharp enough for small print.
const MAX_SIDE = 2000;

export default function OcrTestPage() {
  // "ready" once the scanner has loaded; it starts loading as soon as the
  // page opens so it's usually ready by the time a photo is picked.
  const [scannerState, setScannerState] = useState<"loading" | "ready" | "failed">("loading");
  const [firstDownload, setFirstDownload] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    scannerIsDownloaded().then((saved) => !cancelled && setFirstDownload(!saved));
    loadScanner().then(
      () => !cancelled && setScannerState("ready"),
      () => !cancelled && setScannerState("failed")
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadImage(file: File) {
    setError(null);
    setResult(null);
    const url = URL.createObjectURL(file);
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return url;
    });
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d", { willReadFrequently: true })!.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvasRef.current = canvas;
  }

  async function readBarcode(canvas: HTMLCanvasElement): Promise<string | null> {
    const zx = await import("@zxing/library");
    const { width, height } = canvas;
    const data = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height).data;
    const lum = new Uint8ClampedArray(width * height);
    for (let i = 0, p = 0; p < lum.length; i += 4, p++) {
      lum[p] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    }
    const reader = new zx.MultiFormatReader();
    const hints = new Map();
    hints.set(zx.DecodeHintType.POSSIBLE_FORMATS, [zx.BarcodeFormat.PDF_417, zx.BarcodeFormat.CODE_39]);
    hints.set(zx.DecodeHintType.TRY_HARDER, true);
    reader.setHints(hints);
    try {
      const source = new zx.RGBLuminanceSource(lum, width, height, width, height, 0, 0);
      return reader.decode(new zx.BinaryBitmap(new zx.HybridBinarizer(source))).getText();
    } catch {
      return null; // no barcode found
    }
  }

  async function run() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setError(null);
    setResult(null);
    try {
      const barcodeText = await readBarcode(canvas);
      if (scannerState !== "ready") setStatus("Getting the scanner ready…");
      const service = await loadScanner();
      setScannerState("ready");
      setStatus("Reading the document…");
      const started = performance.now();
      const ocr = await service.recognize(canvas);
      const seconds = (performance.now() - started) / 1000;
      const lines: Line[] = ocr.lines
        .map((items) => ({
          text: items.map((i) => i.text).join(" ").trim(),
          confidence: items.length ? items.reduce((s, i) => s + i.confidence, 0) / items.length : 0,
        }))
        .filter((l) => l.text);
      const texts = lines.map((l) => l.text);
      setResult({
        lines,
        seconds,
        barcode: barcodeText ? { raw: barcodeText, parsed: parseSmartIdBarcode(barcodeText) } : null,
        idNumbers: findSaIdNumbers(barcodeText ? [...texts, barcodeText] : texts),
        fields: labelledFields(texts),
      });
    } catch (err) {
      setError(
        `Couldn't read it: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setStatus(null);
    }
  }

  return (
    <div className="animate-in">
      <PageHeader
        title="Document scan test"
        description="Photograph a copy of a birth certificate or ID and see what can be read automatically."
      />

      <Card as="div" className="mb-4 p-4 text-sm text-foreground">
        The photo is read on this device only. It is never uploaded, saved or logged, and nothing here changes
        any school&apos;s records. Use your own documents, or a school&apos;s copies with their permission.
      </Card>

      <Card as="div" className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1">
          <Label htmlFor="ocr-file">Photo of the document</Label>
          <input
            id="ocr-file"
            type="file"
            accept="image/*"
            className="text-sm"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) loadImage(file).catch(() => setError("That photo couldn't be opened. Try another one."));
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {scannerState === "ready"
            ? "Scanner ready."
            : scannerState === "failed"
              ? "The scanner couldn't load. Check the connection and refresh the page."
              : firstDownload
                ? "Getting the scanner ready. The first time on this phone takes a little longer; after that it's saved on the phone."
                : "Getting the scanner ready…"}
        </p>
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element -- local blob: URL, never uploaded
          <img src={preview} alt="The document photo" className="max-h-80 w-auto self-start rounded-lg border border-border" />
        )}
        <div>
          <Button type="button" onClick={run} disabled={!preview || status !== null}>
            {status ? "Working…" : "Read this document"}
          </Button>
        </div>
        {status && <p className="text-sm text-muted-foreground">{status}</p>}
        {error && <p className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}
      </Card>

      {result && (
        <div className="mt-6 flex flex-col gap-4">
          <Card as="div" className="p-5">
            <h2 className="font-display mb-3 text-sm font-semibold text-foreground">What would be filled in</h2>
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
              {result.barcode?.parsed && (
                <>
                  <dt className="text-muted-foreground">Smart ID barcode</dt>
                  <dd className="text-foreground">
                    {result.barcode.parsed.names} {result.barcode.parsed.surname} · {result.barcode.parsed.idNumber}
                    {result.barcode.parsed.dateOfBirth ? ` · born ${result.barcode.parsed.dateOfBirth}` : ""}
                  </dd>
                </>
              )}
              {(Object.keys(FIELD_LABELS) as LabelledField[]).map((f) =>
                result.fields[f] ? (
                  <FieldRow key={f} label={FIELD_LABELS[f]} value={result.fields[f]!} />
                ) : null
              )}
              {result.idNumbers.map((n, i) => (
                <FieldRow
                  key={n.idNumber}
                  label={`ID number ${result.idNumbers.length > 1 ? i + 1 : ""}`.trim()}
                  value={`${n.idNumber} (${describeSaId(n)})`}
                />
              ))}
            </dl>
            {!result.barcode?.parsed && result.idNumbers.length === 0 && Object.keys(result.fields).length === 0 && (
              <p className="text-sm text-muted-foreground">Nothing could be matched to a field on this one.</p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              ID numbers are only shown if they pass the ID number&apos;s check digit, so a misread digit is left out
              rather than shown wrong. Barcode:{" "}
              {result.barcode ? (result.barcode.parsed ? "smart ID barcode read" : "a barcode was read, but it isn't a smart ID one") : "none found"}.
              Read in {result.seconds.toFixed(1)} s.
            </p>
          </Card>

          <Card as="div" className="p-5">
            <h2 className="font-display mb-3 text-sm font-semibold text-foreground">
              Everything it read ({result.lines.length} lines)
            </h2>
            <ol className="flex flex-col gap-1 text-sm">
              {result.lines.map((l, i) => (
                <li key={i} className="flex items-start justify-between gap-3">
                  <span className="break-all text-foreground">{l.text}</span>
                  <Badge variant={l.confidence >= 0.9 ? "success" : "neutral"}>{Math.round(l.confidence * 100)}%</Badge>
                </li>
              ))}
            </ol>
            {result.barcode && !result.barcode.parsed && (
              <p className="mt-3 break-all text-xs text-muted-foreground">Barcode text: {result.barcode.raw}</p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

function FieldRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{value}</dd>
    </>
  );
}
