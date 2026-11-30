// Photo -> text lines (+ any barcode), all on the device. Shared by the
// "Scan document" button and the /platform/ocr-test page.
import { loadScanner, OCR_ASSET_BASE } from "@/lib/ocr/assets";
import { parseScannedDocument, type ScannedPerson } from "@/lib/ocr/documentFields";

// Long side in pixels. Phone photos are ~4000px; this keeps reading quick
// while staying sharp enough for small print.
const MAX_SIDE = 2000;

export type ReadLine = { text: string; confidence: number };

export async function photoToCanvas(file: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d", { willReadFrequently: true })!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The smart ID card's PDF417 (or an ID book's Code 39) barcode text, if any. */
export async function readBarcode(canvas: HTMLCanvasElement): Promise<string | null> {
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

/** Every line of text on the photo, top to bottom. */
export async function readText(canvas: HTMLCanvasElement): Promise<ReadLine[]> {
  const scanner = await loadScanner();
  const ocr = await scanner.recognize(canvas);
  return ocr.lines
    .map((items) => ({
      text: items.map((i) => i.text).join(" ").trim(),
      confidence: items.length ? items.reduce((s, i) => s + i.confidence, 0) / items.length : 0,
    }))
    .filter((l) => l.text);
}

// Big enough to read the small print later, small enough for the
// documents API (MAX_DOCUMENT_DATA_URL_CHARS, 3,000,000).
const KEEP_LIMIT_CHARS = 2_500_000;

/** The photo as a JPEG data: URL to keep on file as the document itself. */
export async function documentPhotoDataUrl(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    for (const side of [2400, 2000, 1600, 1300]) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.85, 0.75, 0.65]) {
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        if (dataUrl.length <= KEEP_LIMIT_CHARS) return dataUrl;
      }
    }
    throw new Error("That photo is too large to keep. Please try again.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The canvas turned clockwise by 90, 180 or 270 degrees (for sideways photos). */
export function rotateCanvas(src: HTMLCanvasElement, degrees: 90 | 180 | 270): HTMLCanvasElement {
  const out = document.createElement("canvas");
  const quarter = degrees !== 180;
  out.width = quarter ? src.height : src.width;
  out.height = quarter ? src.width : src.height;
  const ctx = out.getContext("2d", { willReadFrequently: true })!;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

/**
 * Read a document and find the people on it. If nobody is found, the photo
 * may be sideways or upside down: it's tried turned 90, 270 and 180 degrees,
 * keeping the first turn that finds someone (else the turn that read the
 * most text, so what was read can be shown).
 */
export async function readPeople(
  canvas: HTMLCanvasElement,
  onStatus?: (s: string) => void
): Promise<{ lines: string[]; people: ScannedPerson[] }> {
  const barcode = await readBarcode(canvas);
  let lines = (await readText(canvas)).map((l) => l.text);
  let people = parseScannedDocument(lines, barcode);
  for (const degrees of [90, 270, 180] as const) {
    if (people.length > 0) break;
    onStatus?.("Nothing found yet — trying the page turned around…");
    const turned = (await readText(rotateCanvas(canvas, degrees))).map((l) => l.text);
    const turnedPeople = parseScannedDocument(turned, barcode);
    if (turnedPeople.length > 0 || turned.length > lines.length) {
      lines = turned;
      people = turnedPeople;
    }
  }
  return { lines, people };
}

/** Each page of a PDF as a canvas (for bulk document upload). */
export async function pdfPages(file: Blob, onPage?: (n: number, total: number) => void): Promise<HTMLCanvasElement[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `${OCR_ASSET_BASE}pdf.worker-${pdfjs.version}.min.mjs`;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const out: HTMLCanvasElement[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      onPage?.(n, doc.numPages);
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(4, MAX_SIDE / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      out.push(canvas);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}

/** A page/photo as a JPEG data: URL small enough to keep as a document. */
export function canvasToDocumentDataUrl(canvas: HTMLCanvasElement): string {
  for (const quality of [0.85, 0.75, 0.65, 0.5]) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length <= KEEP_LIMIT_CHARS) return dataUrl;
  }
  return canvas.toDataURL("image/jpeg", 0.4);
}
