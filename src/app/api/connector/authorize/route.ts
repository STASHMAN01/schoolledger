import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { publicBaseUrl } from "@/lib/applyLink";
import { AUTH_CODE_TTL_MS, newSecret, sha256Hex, withParams } from "@/lib/connector/core";
import { mayUseConnector } from "@/lib/connector/server";
import { checkAuthorizeRequest, pickAuthorizeParams } from "@/lib/connector/authorizeRequest";

// Allow / Cancel on /connect/authorize. Everything in the form is checked
// again here; the hidden fields are never trusted on their own.

function page(req: Request, message: string, status = 400) {
  return new NextResponse(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export async function POST(req: Request) {
  // Same-site form posts only (the session cookie is SameSite=Lax as well).
  const origin = req.headers.get("origin");
  const ownOrigin = publicBaseUrl(new URL(req.url).origin);
  if (origin && origin !== ownOrigin && origin !== new URL(req.url).origin) {
    return page(req, "Request refused.", 403);
  }

  const form = await req.formData().catch(() => null);
  if (!form) return page(req, "Invalid request.");
  const fields = new URLSearchParams();
  for (const [k, v] of form.entries()) if (typeof v === "string") fields.set(k, v);

  const check = await checkAuthorizeRequest(pickAuthorizeParams(fields));
  if (check.kind === "fatal") return page(req, check.message);
  if (check.kind === "redirectError") {
    return NextResponse.redirect(
      withParams(check.redirectUri, { error: check.error, error_description: check.description, state: check.state }),
      303
    );
  }

  if (fields.get("decision") !== "approve") {
    return NextResponse.redirect(
      withParams(check.redirectUri, { error: "access_denied", error_description: "The request was cancelled.", state: check.state }),
      303
    );
  }

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return page(req, "Please sign in again.", 401);

  const organizationId = fields.get("organizationId") ?? "";
  if (!(await mayUseConnector(userId, organizationId))) {
    return page(req, "You can't connect this school. Only owners/admins can, with the connector switched on.", 403);
  }

  const code = newSecret("crc_code");
  await db.connectorAuthCode.create({
    data: {
      codeHash: sha256Hex(code),
      clientId: check.client.id,
      userId,
      organizationId,
      redirectUri: check.redirectUri,
      codeChallenge: check.codeChallenge,
      scope: check.scope,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
    },
  });
  // Tidy up: codes are only good for 10 minutes.
  await db.connectorAuthCode
    .deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } })
    .catch(() => {});

  await logAudit({
    organizationId,
    userId,
    action: "connector.connected",
    entityType: "Connector",
    metadata: { app: check.client.name, returnsTo: new URL(check.redirectUri).host },
  });

  return NextResponse.redirect(withParams(check.redirectUri, { code, state: check.state }), 303);
}
