import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
