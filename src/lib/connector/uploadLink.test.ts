import { beforeAll, describe, expect, it } from "vitest";
import { UPLOAD_LINK_TTL_MS, createUploadToken, readUploadToken } from "./uploadLink";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-for-upload-links";
});

const base = { o: "org1", u: "user1", c: "child1", k: "document" as const, t: "BIRTH_CERTIFICATE" };

describe("upload links", () => {
  it("round-trips while valid", () => {
    const now = 1_000_000;
    const token = createUploadToken(base, now);
    expect(readUploadToken(token, now + 1000)).toMatchObject(base);
  });

  it("expire after 30 minutes", () => {
    const now = 1_000_000;
    const token = createUploadToken(base, now);
    expect(readUploadToken(token, now + UPLOAD_LINK_TTL_MS + 1)).toBeNull();
  });

  it("reject any change to the contents", () => {
    const token = createUploadToken(base);
    const [, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...base, c: "child2", e: Date.now() + 60_000 })).toString("base64url");
    expect(readUploadToken(`${forged}.${sig}`)).toBeNull();
    expect(readUploadToken("garbage")).toBeNull();
  });
});
