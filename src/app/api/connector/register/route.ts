import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { isAllowedRedirectUri, newSecret, sha256Hex } from "@/lib/connector/core";

// OAuth dynamic client registration (RFC 7591), which is how Claude adds
// itself as an app. Registering grants nothing: every connection still
// needs an owner/admin to sign in and approve it on /connect/authorize,
// which shows the app's name AND the site it sends the approval back to.

const registerSchema = z.object({
  client_name: z.string().trim().min(1).max(100).optional(),
  redirect_uris: z.array(z.string()).min(1).max(5),
  token_endpoint_auth_method: z.enum(["none", "client_secret_post", "client_secret_basic"]).optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

function oauthError(error: string, description: string, status = 400) {
  return NextResponse.json({ error, error_description: description }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  if (!rateLimit(`connector:register:${ip}`, { limit: 20, windowMs: 60 * 60 * 1000 }).allowed) {
    return oauthError("invalid_request", "Too many registrations. Try again later.", 429);
  }

  const parsed = registerSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return oauthError("invalid_client_metadata", "Invalid registration.");
  const body = parsed.data;

  if (!body.redirect_uris.every(isAllowedRedirectUri)) {
    return oauthError("invalid_redirect_uri", "Redirect URIs must be https (or a loopback address).");
  }
  const grantTypes = body.grant_types ?? ["authorization_code", "refresh_token"];
  if (!grantTypes.every((g) => g === "authorization_code" || g === "refresh_token")) {
    return oauthError("invalid_client_metadata", "Only authorization_code and refresh_token are supported.");
  }
  if (body.response_types && !body.response_types.every((r) => r === "code")) {
    return oauthError("invalid_client_metadata", "Only the code response type is supported.");
  }

  const authMethod = body.token_endpoint_auth_method ?? "none";
  const clientSecret = authMethod === "none" ? undefined : newSecret("crc_cs");
  const client = await db.connectorClient.create({
    data: {
      name: body.client_name ?? "Unnamed app",
      redirectUris: body.redirect_uris,
      clientSecretHash: clientSecret ? sha256Hex(clientSecret) : null,
    },
  });

  return NextResponse.json(
    {
      client_id: client.id,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: grantTypes,
      response_types: ["code"],
      token_endpoint_auth_method: authMethod,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
