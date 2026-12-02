// upload_document helpers with no imports, so they can be unit-tested.

export const UPLOAD_MIME_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;

/** What the bytes really are, from their first bytes. */
export function sniffMime(bytes: Buffer): (typeof UPLOAD_MIME_TYPES)[number] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  return null;
}

/** base64 (optionally a full data: URL) -> bytes, or null if it isn't base64. */
export function decodeBase64(input: string): Buffer | null {
  const raw = input.trim().replace(/^data:[^;,]+;base64,/, "").replace(/\s+/g, "");
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  return Buffer.from(raw, "base64");
}
