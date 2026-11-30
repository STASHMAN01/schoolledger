import path from "node:path";
import type { NextConfig } from "next";

// The document scanner (src/lib/ocr/assets.ts) runs onnxruntime-web on plain
// WebAssembly with the runtime files Crechely serves from /ocr/v1/. The
// package's default build also carries WebGPU support and asks for a
// different runtime file (ort-wasm-simd-threaded.jsep.*), which isn't
// hosted -- that broke the first live scan. Point every import of
// "onnxruntime-web" (ours and ppu-paddle-ocr's) at the WebAssembly-only build.
const ORT_WASM_ONLY = path.join(process.cwd(), "node_modules/onnxruntime-web/dist/ort.wasm.min.mjs");

const nextConfig: NextConfig = {
  webpack(config) {
    config.resolve.alias = { ...config.resolve.alias, "onnxruntime-web$": ORT_WASM_ONLY };
    return config;
  },
  turbopack: {
    resolveAlias: { "onnxruntime-web": "./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs" },
  },
  // The Accounting classes page used to live at /categories (24 Sept 2026:
  // renamed to /classes now that every screen says "class"). Old bookmarks
  // and links keep working.
  // The service worker must never be served from a stale cache, or a fix
  // to it would not reach installed apps. (Browsers also cap its HTTP
  // caching at 24h, but make it explicit.)
  async headers() {
    return [
      {
        // Document scanner files (scripts/fetch-ocr-assets.mjs). Versioned
        // folder, so they can be cached for a year: phones download once.
        source: "/ocr/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/dashboard/accounting/categories",
        destination: "/dashboard/accounting/classes",
        permanent: true,
      },
      {
        source: "/dashboard/accounting/categories/:path*",
        destination: "/dashboard/accounting/classes/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
