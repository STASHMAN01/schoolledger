import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  isAllowedRedirectUri,
  isValidCodeChallenge,
  newSecret,
  sameHash,
  sha256Hex,
  verifyPkceS256,
  withParams,
} from "./core";

function challengeFor(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

describe("PKCE S256", () => {
  const verifier = "a".repeat(20) + "-._~" + "B9".repeat(10);

  it("accepts the matching verifier", () => {
    expect(verifyPkceS256(verifier, challengeFor(verifier))).toBe(true);
  });

  it("rejects a different verifier", () => {
    expect(verifyPkceS256(verifier + "x", challengeFor(verifier))).toBe(false);
  });

  it("rejects a too-short verifier even if the hash matches", () => {
    const short = "abc";
    expect(verifyPkceS256(short, challengeFor(short))).toBe(false);
  });

  it("rejects a plain (non-S256) challenge", () => {
    expect(isValidCodeChallenge(verifier)).toBe(false);
    expect(verifyPkceS256(verifier, verifier)).toBe(false);
  });
});

describe("redirect URIs", () => {
  it("allows https and loopback http", () => {
    expect(isAllowedRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:6274/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1/cb")).toBe(true);
  });

  it("refuses plain http, other schemes, fragments and credentials", () => {
    expect(isAllowedRedirectUri("http://evil.example/cb")).toBe(false);
    expect(isAllowedRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isAllowedRedirectUri("https://claude.ai/cb#x")).toBe(false);
    expect(isAllowedRedirectUri("https://user:pw@claude.ai/cb")).toBe(false);
    expect(isAllowedRedirectUri("not a url")).toBe(false);
  });
});

describe("secrets", () => {
  it("are prefixed, random and hash consistently", () => {
    const a = newSecret("crc_at");
    const b = newSecret("crc_at");
    expect(a.startsWith("crc_at_")).toBe(true);
    expect(a).not.toBe(b);
    expect(sameHash(sha256Hex(a), sha256Hex(a))).toBe(true);
    expect(sameHash(sha256Hex(a), sha256Hex(b))).toBe(false);
  });
});

describe("withParams", () => {
  it("keeps the redirect URI's own query", () => {
    const out = new URL(withParams("https://claude.ai/cb?x=1", { code: "c", state: "s", missing: undefined }));
    expect(out.searchParams.get("x")).toBe("1");
    expect(out.searchParams.get("code")).toBe("c");
    expect(out.searchParams.get("state")).toBe("s");
    expect(out.searchParams.has("missing")).toBe(false);
  });
});
