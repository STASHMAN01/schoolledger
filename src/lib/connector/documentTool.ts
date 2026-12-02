// Claude connector: upload_document (Dylan, 2 Dec 2026). Saves a file sent
// as base64 to a child's documents, exactly like an upload from the
// child's Documents tab: it runs that tab's own route (POST
// .../children/[childId]/documents) in-process as the connected admin, so
// storage, the activity log and "required document received" are the same.
//
// Limits (and why): the Documents tab stores at most MAX_DOCUMENT_DATA_URL_CHARS
// (about 2.2 MB of file). Photos larger than that are shrunk here the way
// the tab shrinks them on the phone; PDFs can't be shrunk, so they must fit.
// A request to Crechely can't be bigger than 4.5 MB (Vercel), which caps
// what can arrive as base64 at about 3.3 MB of file.

import { z } from "zod";
import { DOCUMENT_TYPE_KEYS, DOCUMENT_TYPES, MAX_DOCUMENT_DATA_URL_CHARS } from "@/lib/documents";
import * as childDocs from "@/app/api/organizations/[organizationId]/children/[childId]/documents/route";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { apiBase, callRoute, tidyForClaude, type RouteHandler } from "./callRoute";
import { UPLOAD_LINK_TTL_MS, createUploadToken } from "./uploadLink";
import { UPLOAD_MIME_TYPES, decodeBase64, sniffMime } from "./documentBytes";
import type { ConnectorTool, ToolResult } from "./tools";

export const MAX_UPLOAD_DOCUMENT_BYTES = 5 * 1024 * 1024;
const MIME = UPLOAD_MIME_TYPES;

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

const dataUrl = (mime: string, bytes: Buffer) => `data:${mime};base64,${bytes.toString("base64")}`;

/** Shrinks a photo until it fits what the Documents tab stores; null if it can't. */
async function fitPhoto(bytes: Buffer): Promise<string | null> {
  const sharp = (await import("sharp")).default;
  for (const [size, quality] of [
    [2200, 82],
    [1800, 75],
    [1400, 68],
    [1100, 60],
  ] as const) {
    const out = await sharp(bytes).rotate().resize(size, size, { fit: "inside", withoutEnlargement: true }).jpeg({ quality }).toBuffer();
    const url = dataUrl("image/jpeg", out);
    if (url.length <= MAX_DOCUMENT_DATA_URL_CHARS) return url;
  }
  return null;
}

export type SaveDocumentInput = {
  childId: string;
  documentType: string;
  guardianId?: string;
  fileName?: string;
  mimeType: (typeof MIME)[number];
  bytes: Buffer;
};

/**
 * Checks, shrinks if needed, and saves a file to a child's documents
 * through the Documents tab's own route, as `actor`. Shared by
 * upload_document and create_direct_upload's URL.
 */
export async function saveChildDocument(
  actor: { userId: string; organizationId: string },
  input: SaveDocumentInput
): Promise<{ ok: true; documentId: string | null; shrunkToFit: boolean } | { ok: false; error: string; status: number }> {
  const { bytes } = input;
  if (bytes.length === 0) return { ok: false, status: 400, error: "The file is empty." };
  if (bytes.length > MAX_UPLOAD_DOCUMENT_BYTES) {
    return { ok: false, status: 413, error: `That file is ${(bytes.length / 1048576).toFixed(1)} MB; the most is 5 MB. Use create_upload_link, or a smaller scan.` };
  }
  const actual = sniffMime(bytes);
  if (!actual) return { ok: false, status: 415, error: "That file isn't a JPEG, PNG or PDF." };
  if (actual !== input.mimeType) return { ok: false, status: 415, error: `The type says ${input.mimeType} but the file is a ${actual}.` };

  const original = dataUrl(actual, bytes);
  let file = original;
  if (file.length > MAX_DOCUMENT_DATA_URL_CHARS) {
    if (actual === "application/pdf") {
      return { ok: false, status: 413, error: `That PDF is ${(bytes.length / 1048576).toFixed(1)} MB; PDFs must be under about 2.2 MB. Scan it as a photo instead, or use create_upload_link.` };
    }
    const fitted = await fitPhoto(bytes).catch(() => null);
    if (!fitted) return { ok: false, status: 413, error: "That photo couldn't be made small enough. Use create_upload_link instead." };
    file = fitted;
  }

  const res = await callRoute(actor, childDocs.POST as unknown as RouteHandler, "POST", "/children/{childId}/documents", { childId: input.childId }, {
    body: {
      type: input.documentType,
      ...(input.guardianId ? { guardianId: input.guardianId } : {}),
      ...(input.fileName ? { fileName: input.fileName } : {}),
      file,
    },
  });
  const data = tidyForClaude(res.data) as { error?: string; document?: { id: string } } | null;
  if (res.status >= 400) {
    return { ok: false, status: res.status, error: res.status === 404 ? "No child with that id. Use find_children." : String(data?.error ?? `Not saved (${res.status}).`) };
  }
  return { ok: true, documentId: data?.document?.id ?? null, shrunkToFit: file !== original };
}

const schema = z
  .object({
    childId: z.string().min(1),
    documentType: z.enum(DOCUMENT_TYPE_KEYS as [string, ...string[]]),
    guardianId: z.string().min(1).optional(),
    fileName: z.string().trim().max(200).optional(),
    mimeType: z.enum(MIME),
    contentBase64: z.string().min(1),
    confirmedByUser: z.literal(true),
  })
  .refine((v) => v.documentType !== "GUARDIAN_ID" || !!v.guardianId, {
    message: "guardianId is required for a GUARDIAN_ID document (list_guardians).",
    path: ["guardianId"],
  });

export const uploadDocumentTool: ConnectorTool = {
  name: "upload_document",
  title: "Upload a document",
  description:
    "Saves a file to a child's Documents, exactly like uploading it on the child's Documents tab (marks that required " +
    "document as received). Send the file as base64 in contentBase64 with its mimeType (image/jpeg, image/png or " +
    "application/pdf). Photos up to about 3 MB are shrunk to fit; PDFs must be under about 2.2 MB. Only for files you " +
    "actually have the bytes of; for a photo on the user's phone use create_upload_link instead. Document types: " +
    DOCUMENT_TYPES.map((d) => d.type).join(", ") +
    ". GUARDIAN_ID needs guardianId. Confirm the child and document type with the user first, then pass confirmedByUser: true.",
  inputSchema: {
    type: "object",
    properties: {
      childId: { type: "string" },
      documentType: { type: "string", enum: DOCUMENT_TYPE_KEYS },
      guardianId: { type: "string", description: "Required for GUARDIAN_ID (list_guardians)." },
      fileName: { type: "string", description: 'e.g. "Surname Name - Birth certificate.jpg"' },
      mimeType: { type: "string", enum: [...MIME] },
      contentBase64: { type: "string", description: "The file's contents, base64." },
      confirmedByUser: { type: "boolean", const: true },
    },
    required: ["childId", "documentType", "mimeType", "contentBase64", "confirmedByUser"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  run: async (ctx, args) => {
    const parsed = schema.safeParse(args);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === "confirmedByUser") return fail("Confirm the child and document with the user first, then call again with confirmedByUser: true.");
      if (issue?.path[0] === "mimeType") return fail("mimeType must be image/jpeg, image/png or application/pdf.");
      if (issue?.path[0] === "documentType") return fail(`documentType must be one of: ${DOCUMENT_TYPE_KEYS.join(", ")}.`);
      return fail(parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
    }
    const input = parsed.data;

    const bytes = decodeBase64(input.contentBase64);
    if (!bytes || bytes.length === 0) return fail("contentBase64 isn't valid base64.");
    const saved = await saveChildDocument(ctx, {
      childId: input.childId,
      documentType: input.documentType,
      guardianId: input.guardianId,
      fileName: input.fileName,
      mimeType: input.mimeType,
      bytes,
    });
    if (!saved.ok) return fail(saved.error);
    const result = {
      saved: true,
      documentId: saved.documentId,
      documentType: input.documentType,
      label: DOCUMENT_TYPES.find((d) => d.type === input.documentType)?.label,
      shrunkToFit: saved.shrunkToFit,
    };
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  },
};

// ---------------------------------------------------------------------------
// create_direct_upload (Dylan, 2 Dec 2026): a one-time URL (30 minutes) that
// takes the raw file bytes in one PUT, no login, and saves them exactly
// like upload_document. See src/app/api/upload-link/direct/[token]/route.ts.

const directSchema = z
  .object({
    childId: z.string().min(1),
    documentType: z.enum(DOCUMENT_TYPE_KEYS as [string, ...string[]]),
    guardianId: z.string().min(1).optional(),
    fileName: z.string().trim().max(200).optional(),
    mimeType: z.enum(MIME),
    confirmedByUser: z.literal(true),
  })
  .refine((v) => v.documentType !== "GUARDIAN_ID" || !!v.guardianId, {
    message: "guardianId is required for a GUARDIAN_ID document (list_guardians).",
    path: ["guardianId"],
  });

export const createDirectUploadTool: ConnectorTool = {
  name: "create_direct_upload",
  title: "Direct upload URL for a document",
  description:
    "Makes a one-time URL (valid 30 minutes, no login needed) that accepts the raw file in one PUT, e.g. " +
    'curl -X PUT --data-binary @"file.jpg" -H "Content-Type: image/jpeg" "<url>". The PUT saves the file to the ' +
    "child's Documents exactly like upload_document (activity log, required document marked received) and replies " +
    "with the documentId; no finalise step. Same limits: max 5 MB (about 4.5 MB on the live site), photos shrunk to " +
    "fit, PDFs under about 2.2 MB. The Content-Type of the PUT must equal mimeType. GUARDIAN_ID needs guardianId. " +
    "Confirm the child and document with the user first, then pass confirmedByUser: true.",
  inputSchema: {
    type: "object",
    properties: {
      childId: { type: "string" },
      documentType: { type: "string", enum: DOCUMENT_TYPE_KEYS },
      guardianId: { type: "string", description: "Required for GUARDIAN_ID (list_guardians)." },
      fileName: { type: "string" },
      mimeType: { type: "string", enum: [...MIME] },
      confirmedByUser: { type: "boolean", const: true },
    },
    required: ["childId", "documentType", "mimeType", "confirmedByUser"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  run: async (ctx, args) => {
    const parsed = directSchema.safeParse(args);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === "confirmedByUser") return fail("Confirm the child and document with the user first, then call again with confirmedByUser: true.");
      if (issue?.path[0] === "mimeType") return fail("mimeType must be image/jpeg, image/png or application/pdf.");
      if (issue?.path[0] === "documentType") return fail(`documentType must be one of: ${DOCUMENT_TYPE_KEYS.join(", ")}.`);
      return fail(parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
    }
    const input = parsed.data;
    const child = await db.child.findFirst({
      where: { id: input.childId, organizationId: ctx.organizationId, deletedAt: null },
      select: { firstName: true, lastName: true },
    });
    if (!child) return fail("No child with that id. Use find_children.");
    if (input.guardianId) {
      const g = await db.guardian.findFirst({ where: { id: input.guardianId, childId: input.childId, organizationId: ctx.organizationId }, select: { id: true } });
      if (!g) return fail("That guardian isn't one of this child's. Use list_guardians.");
    }
    const token = createUploadToken({
      o: ctx.organizationId,
      u: ctx.userId,
      c: input.childId,
      k: "direct",
      t: input.documentType,
      ...(input.guardianId ? { g: input.guardianId } : {}),
      ...(input.fileName ? { n: input.fileName } : {}),
      m: input.mimeType,
      x: randomUUID(),
    });
    const url = `${apiBase()}/api/upload-link/direct/${token}`;
    const result = {
      url,
      method: "PUT",
      contentType: input.mimeType,
      for: `${child.firstName} ${child.lastName}`,
      document: DOCUMENT_TYPES.find((d) => d.type === input.documentType)?.label,
      validForMinutes: UPLOAD_LINK_TTL_MS / 60_000,
      oneTime: true,
      curl: `curl -X PUT --data-binary @"${input.fileName ?? "file"}" -H "Content-Type: ${input.mimeType}" "${url}"`,
      finalise: "Not needed: the PUT saves the document and replies {saved, documentId}.",
    };
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  },
};
