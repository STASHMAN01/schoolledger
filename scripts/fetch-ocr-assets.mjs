// Puts the document scanner's files into public/ocr/ so Crechely serves them
// itself (Dylan, 30 Nov 2026: "I want it to stay on Crechely"), instead of
// each phone fetching them from Hugging Face and jsDelivr.
//
//   - the reading model (PaddleOCR PP-OCRv5 English mobile, the one Dylan
//     tested on a birth certificate): downloaded once per build from
//     Hugging Face, pinned to one revision and checked against SHA-256
//     fingerprints, so the files can never change underneath us;
//   - the onnxruntime-web runtime: copied from node_modules.
//
// Runs on `npm install` (postinstall), which Vercel does before every build.
// Never fails the install: if a download fails, the site still deploys and
// the scanner says it isn't available (logged loudly here). A fingerprint
// MISMATCH does fail, on Vercel, because that means the file isn't the one
// we tested.
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Bump together with OCR_ASSET_BASE in src/lib/ocr/assets.ts whenever a file
// changes, so phones don't keep an old copy (they're cached for a year).
const VERSION = "v1";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "public", "ocr", VERSION);
const REPO = "snowfluke/ppu-paddle-ocr-models";
// Pinned 30 Nov 2026 from the first Vercel build (null = print what to pin).
const REVISION = "3cbb26882389013ed863b66a78e52376b5ff0f0a";

const MODELS = [
  { remote: "detection/PP-OCRv5_mobile_det_infer.ort", local: "det.ort", sha256: "30acfc4e21f2a23669d01a75aaeb92190f96874613108a0f7086bed264420abc" },
  { remote: "recognition/multi/en/v5/en_PP-OCRv5_mobile_rec_infer.ort", local: "rec.ort", sha256: "74ff9e508379375b5149a3c7764221fa9ba7680b7e2f2e458f26b7c7993a89b0" },
  { remote: "recognition/multi/en/v5/ppocrv5_en_dict.txt", local: "dict.txt", sha256: "c60d46e9e01d500ed6388fe8681051eac9cf6692e0d57238315be171927a0a1b" },
];

const RUNTIME = ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"];

const onVercel = Boolean(process.env.VERCEL);
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const exists = (p) => stat(p).then(() => true, () => false);

async function main() {
  await mkdir(outDir, { recursive: true });

  for (const name of RUNTIME) {
    await copyFile(join(root, "node_modules", "onnxruntime-web", "dist", name), join(outDir, name));
  }
  // The PDF reader's worker (bulk document upload), named by version so a
  // pdfjs-dist upgrade never meets a year-cached old worker.
  const pdfjsVersion = JSON.parse(await readFile(join(root, "node_modules", "pdfjs-dist", "package.json"), "utf8")).version;
  await copyFile(
    join(root, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs"),
    join(outDir, `pdf.worker-${pdfjsVersion}.min.mjs`)
  );

  let revision = REVISION;
  if (!revision) {
    const res = await fetch(`https://huggingface.co/api/models/${REPO}/revision/main`);
    if (!res.ok) throw new Error(`Hugging Face revision lookup: HTTP ${res.status}`);
    revision = (await res.json()).sha;
    console.log(`[ocr-assets] UNPINNED: Hugging Face revision is ${revision}`);
  }

  for (const m of MODELS) {
    const target = join(outDir, m.local);
    if (await exists(target)) {
      const buf = await readFile(target);
      if (!m.sha256 || sha(buf) === m.sha256) continue; // already here
    }
    const url = `https://huggingface.co/${REPO}/resolve/${revision}/${m.remote}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${m.remote}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = sha(buf);
    if (m.sha256 && got !== m.sha256) {
      const msg = `[ocr-assets] FINGERPRINT MISMATCH for ${m.remote}: expected ${m.sha256}, got ${got}`;
      if (onVercel) {
        console.error(msg);
        process.exit(1);
      }
      throw new Error(msg);
    }
    if (!m.sha256) console.log(`[ocr-assets] UNPINNED: ${m.local} sha256 ${got} (${buf.length} bytes)`);
    await writeFile(target, buf);
  }
  console.log(`[ocr-assets] ready in public/ocr/${VERSION}`);
}

main().catch((err) => {
  console.warn(`[ocr-assets] WARNING: document scanner files not downloaded (${err.message}). The scan page will say it's unavailable.`);
});
