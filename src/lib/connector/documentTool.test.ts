import { describe, expect, it } from "vitest";
import { decodeBase64, sniffMime } from "./documentBytes";

describe("upload_document helpers", () => {
  it("recognises JPEG, PNG and PDF by their first bytes", () => {
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe("image/jpeg");
    expect(sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffMime(Buffer.from("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffMime(Buffer.from("GIF89a"))).toBeNull();
  });

  it("decodes plain base64 and data: URLs, and rejects anything else", () => {
    expect(decodeBase64("JVBERi0x")?.toString()).toBe("%PDF-1");
    expect(decodeBase64("data:application/pdf;base64,JVBERi0x")?.toString()).toBe("%PDF-1");
    expect(decodeBase64("not base64!")).toBeNull();
    expect(decodeBase64("")).toBeNull();
  });
});
