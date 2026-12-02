// Claude connector: one-time upload links (Dylan, 1 Dec 2026). Files can't
// travel through the connector, so for "add this birth certificate to X"
// Claude makes a link, valid 30 minutes, that opens /upload/<token>: the
// person picks the file there and it's saved through the app's own
// document / child-photo routes, as the owner/admin who asked.
//
// The token is signed with AUTH_SECRET (no table): it names the school,
// person, child and what to upload, and expires. It's re-checked on use
// (still an owner/admin, connector still on).

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const UPLOAD_LINK_TTL_MS = 30 * 60 * 1000;

const payloadSchema = z.object({
  o: z.string(), // organizationId
  u: z.string(), // userId
  c: z.string(), // childId
  // "direct" (create_direct_upload): raw bytes PUT to /api/upload-link/direct/<token>.
  k: z.enum(["document", "photo", "direct"]),
  t: z.string().optional(), // document type
  g: z.string().optional(), // guardianId (parent ID documents)
  n: z.string().optional(), // direct: file name to store
  m: z.enum(["image/jpeg", "image/png", "application/pdf"]).optional(), // direct: declared type
  x: z.string().optional(), // direct: one-time code, recorded when used
  e: z.number(), // expires at, ms
});
export type UploadLinkPayload = z.infer<typeof payloadSchema>;

function secret(): string {
  const s = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return s;
}

function sign(data: string): string {
  return createHmac("sha256", `upload-link:${secret()}`).update(data).digest("base64url");
}

export function createUploadToken(p: Omit<UploadLinkPayload, "e">, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ ...p, e: now + UPLOAD_LINK_TTL_MS })).toString("base64url");
  return `${data}.${sign(data)}`;
}

/** The link's contents if the signature is right and it hasn't expired, else null. */
export function readUploadToken(token: string, now = Date.now()): UploadLinkPayload | null {
  const [data, sig] = token.split(".");
  if (!data || !sig) return null;
  const expected = Buffer.from(sign(data));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = payloadSchema.safeParse(JSON.parse(Buffer.from(data, "base64url").toString("utf8")));
    if (!parsed.success || parsed.data.e < now) return null;
    return parsed.data;
  } catch {
    return null;
  }
}
