// Claude connector (docs/PLAN.md "Claude connector", step 1): the pure
// pieces of the OAuth 2.1 flow, kept free of database and Next imports so
// they can be unit-tested on their own (core.test.ts).
//
// Secrets (client secrets, authorisation codes, access/refresh tokens) are
// random 256-bit values handed out once and only ever stored as SHA-256
// hashes, the same approach as invite and password-reset tokens.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const CONNECTOR_SCOPE = "crechely";
export const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes, single use
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
// Refresh tokens rotate on every use, so an active connection keeps
// working; one left unused for 30 days has to be approved again.
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** A new random secret, with a readable prefix so a leaked one is recognisable. */
export function newSecret(prefix: "crc_at" | "crc_rt" | "crc_code" | "crc_cs"): string {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}

/** Constant-time comparison of two hex digests. */
export function sameHash(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// RFC 7636: verifier is 43-128 chars of [A-Z a-z 0-9 - . _ ~].
const PKCE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
// S256 challenge: base64url of a SHA-256 digest = 43 chars, no padding.
const PKCE_CHALLENGE = /^[A-Za-z0-9\-_]{43}$/;

export function isValidCodeChallenge(challenge: string): boolean {
  return PKCE_CHALLENGE.test(challenge);
}

/** PKCE S256 check: base64url(sha256(verifier)) must equal the challenge. */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!PKCE_VERIFIER.test(verifier) || !isValidCodeChallenge(challenge)) return false;
  const computed = createHash("sha256").update(verifier, "ascii").digest("base64url");
  return sameHash(computed, challenge);
}

/**
 * Whether a client may register this redirect URI. HTTPS only, except
 * loopback addresses for desktop apps (RFC 8252). No fragments, no
 * credentials in the URL.
 */
export function isAllowedRedirectUri(raw: string): boolean {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") {
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  }
  return false;
}

/** The host shown on the approval screen, so a look-alike app is spotted. */
export function redirectHost(raw: string): string {
  try {
    return new URL(raw).host;
  } catch {
    return raw;
  }
}

/** Adds OAuth response parameters to a redirect URI, keeping its own query. */
export function withParams(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, v);
  }
  return url.toString();
}
