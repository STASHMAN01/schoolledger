// Loading the document scanner from Crechely's own files (put in
// public/ocr/<version>/ by scripts/fetch-ocr-assets.mjs at build time).
//
// The model files are kept in the browser's Cache Storage after the first
// download, so a phone fetches them ONCE, not on every visit. The runtime
// (.wasm) is cached by the browser through the year-long Cache-Control set
// in next.config.ts. Bump the version (here AND in the script) whenever a
// file changes.
export const OCR_ASSET_BASE = "/ocr/v1/";
const CACHE_NAME = "crechely-scanner-v1";
const MODEL_FILES = ["det.ort", "rec.ort", "dict.txt"] as const;

/** True when this browser already has the model files saved. */
export async function scannerIsDownloaded(): Promise<boolean> {
  try {
    const cache = await caches.open(CACHE_NAME);
    const hits = await Promise.all(MODEL_FILES.map((f) => cache.match(OCR_ASSET_BASE + f)));
    return hits.every(Boolean);
  } catch {
    return false; // no Cache Storage (private mode, old browser)
  }
}

async function cachedBytes(file: string): Promise<ArrayBuffer> {
  const url = OCR_ASSET_BASE + file;
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(url);
    if (hit) return hit.arrayBuffer();
  } catch {
    cache = null;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error("The scanner isn't available right now. Please try again later.");
  if (cache) {
    try {
      await cache.put(url, res.clone());
    } catch {
      // Storage full or blocked: still works, it just downloads again next time.
    }
  }
  return res.arrayBuffer();
}

export type Scanner = {
  recognize: (canvas: HTMLCanvasElement) => Promise<{ lines: { text: string; confidence: number }[][] }>;
};

let scanner: Promise<Scanner> | null = null;

/** The scanner, loaded once per page (shared by every scan on the page). */
export function loadScanner(): Promise<Scanner> {
  if (!scanner) {
    scanner = (async () => {
      const [ort, lib, detection, recognition, dictionary] = await Promise.all([
        import("onnxruntime-web"),
        import("ppu-paddle-ocr/web"),
        cachedBytes("det.ort"),
        cachedBytes("rec.ort"),
        cachedBytes("dict.txt"),
      ]);
      // Runtime from our own files, plain WebAssembly only (one .wasm file
      // to host; WebGPU would need a second, bigger one).
      ort.env.wasm.wasmPaths = OCR_ASSET_BASE;
      const service = new lib.PaddleOcrService({
        model: { detection, recognition, charactersDictionary: dictionary },
        session: { executionProviders: ["wasm"] },
      });
      await service.initialize();
      return { recognize: (c: HTMLCanvasElement) => service.recognize(c) };
    })();
    // A failed load (offline, say) can be retried.
    scanner.catch(() => {
      scanner = null;
    });
  }
  return scanner;
}
