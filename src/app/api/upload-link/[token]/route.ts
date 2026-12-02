import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { readUploadToken } from "@/lib/connector/uploadLink";
import { mayUseConnector } from "@/lib/connector/server";
import { callRoute, tidyForClaude, type RouteHandler } from "@/lib/connector/callRoute";
import * as childDocs from "@/app/api/organizations/[organizationId]/children/[childId]/documents/route";
import * as childOne from "@/app/api/organizations/[organizationId]/children/[childId]/route";

// One-time upload link from Claude (src/lib/connector/uploadLink.ts). The
// file is saved through the app's own routes, as the owner/admin who asked
// Claude for the link: a document via POST .../documents, a profile photo
// via PATCH .../children/[childId] (photo consent checked there).

const bodySchema = z.object({ file: z.string().min(1), fileName: z.string().max(200).optional() });

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const ip = clientIp(req.headers);
  if (!rateLimit(`upload-link:${ip}`, { limit: 30, windowMs: 15 * 60 * 1000 }).allowed) {
    return NextResponse.json({ error: "Too many uploads. Try again in a few minutes." }, { status: 429 });
  }
  const { token } = await params;
  const link = readUploadToken(token);
  if (!link || link.k === "direct") return NextResponse.json({ error: "This link has expired. Ask Claude for a new one." }, { status: 410 });
  if (!(await mayUseConnector(link.u, link.o))) {
    return NextResponse.json({ error: "This link can no longer be used." }, { status: 403 });
  }
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });

  const actor = { userId: link.u, organizationId: link.o };
  const res =
    link.k === "photo"
      ? await callRoute(actor, childOne.PATCH as unknown as RouteHandler, "PATCH", "/children/{childId}", { childId: link.c }, {
          body: { photoImage: body.data.file },
        })
      : await callRoute(actor, childDocs.POST as unknown as RouteHandler, "POST", "/children/{childId}/documents", { childId: link.c }, {
          body: { type: link.t, ...(link.g ? { guardianId: link.g } : {}), fileName: body.data.fileName, file: body.data.file },
        });
  const data = tidyForClaude(res.data) as { error?: string } | null;
  if (res.status >= 400) return NextResponse.json({ error: data?.error ?? "The upload didn't work. Please try again." }, { status: res.status });
  return NextResponse.json({ ok: true });
}
