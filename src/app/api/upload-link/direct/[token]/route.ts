import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { readUploadToken } from "@/lib/connector/uploadLink";
import { mayUseConnector } from "@/lib/connector/server";
import { MAX_UPLOAD_DOCUMENT_BYTES, saveChildDocument } from "@/lib/connector/documentTool";

// create_direct_upload's URL (Dylan, 2 Dec 2026): one PUT of the raw file
// bytes, no login or cookies, e.g.
//   curl -X PUT --data-binary @"file.jpg" -H "Content-Type: image/jpeg" "<url>"
// Saved exactly like upload_document (the Documents tab's own route, as
// the owner/admin who asked Claude for the URL). No finalise step: the PUT
// saves the document and returns its id. One use: the link's one-time
// code is recorded in the activity log, and a second upload is refused.

type Params = { params: Promise<{ token: string }> };

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function alreadyUsed(organizationId: string, code: string) {
  const used = await db.auditLog.findFirst({
    where: { organizationId, action: "connector.directUpload", metadata: { path: ["code"], equals: code } },
    select: { metadata: true },
  });
  return used ? ((used.metadata as { documentId?: string } | null)?.documentId ?? null) || "used" : null;
}

export async function GET(_req: Request, { params }: Params) {
  const { token } = await params;
  const link = readUploadToken(token);
  if (!link || link.k !== "direct" || !link.m || !link.x) return json({ error: "This upload link has expired or isn't valid. Ask Claude for a new one." }, 410);
  const used = await alreadyUsed(link.o, link.x);
  return json({
    method: "PUT",
    contentType: link.m,
    maxBytes: MAX_UPLOAD_DOCUMENT_BYTES,
    expiresAt: new Date(link.e).toISOString(),
    used: Boolean(used),
  });
}

export async function PUT(req: Request, { params }: Params) {
  const ip = clientIp(req.headers);
  if (!rateLimit(`direct-upload:${ip}`, { limit: 30, windowMs: 15 * 60 * 1000 }).allowed) {
    return json({ error: "Too many uploads. Try again in a few minutes." }, 429);
  }
  const { token } = await params;
  const link = readUploadToken(token);
  if (!link || link.k !== "direct" || !link.m || !link.x || !link.t) {
    return json({ error: "This upload link has expired or isn't valid. Ask Claude for a new one." }, 410);
  }
  if (!(await mayUseConnector(link.u, link.o))) return json({ error: "This link can no longer be used." }, 403);
  const used = await alreadyUsed(link.o, link.x);
  if (used) return json({ error: "This link has already been used. Ask Claude for a new one.", ...(used !== "used" ? { documentId: used } : {}) }, 409);

  const contentType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (contentType !== link.m) {
    return json({ error: `Send the file with Content-Type: ${link.m} (got ${contentType || "none"}).` }, 415);
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_UPLOAD_DOCUMENT_BYTES) return json({ error: "That file is over 5 MB." }, 413);

  const bytes = Buffer.from(await req.arrayBuffer());
  const saved = await saveChildDocument(
    { userId: link.u, organizationId: link.o },
    { childId: link.c, documentType: link.t, guardianId: link.g, fileName: link.n, mimeType: link.m, bytes }
  );
  if (!saved.ok) return json({ error: saved.error }, saved.status);

  await logAudit({
    organizationId: link.o,
    userId: link.u,
    action: "connector.directUpload",
    entityType: "Child",
    entityId: link.c,
    metadata: { code: link.x, documentId: saved.documentId, document: link.t },
  });
  return json({ saved: true, documentId: saved.documentId, shrunkToFit: saved.shrunkToFit }, 201);
}
