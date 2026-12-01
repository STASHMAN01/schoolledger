import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import {
  ACCESS_TOKEN_TTL_MS,
  CONNECTOR_SCOPE,
  REFRESH_TOKEN_TTL_MS,
  newSecret,
  sameHash,
  sha256Hex,
  verifyPkceS256,
} from "@/lib/connector/core";
import { mayUseConnector } from "@/lib/connector/server";

// OAuth token endpoint for the Claude connector: exchanges a one-time
// approval code (with its PKCE verifier) for an access + refresh token,
// and rotates the pair on refresh. Every exchange re-checks that the
// person is still an owner/admin and the school still has the connector
// switched on.

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

function oauthError(error: string, description: string, status = 400) {
  return NextResponse.json({ error, error_description: description }, { status, headers: NO_STORE });
}

async function readParams(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) if (typeof v === "string") params.set(k, v);
    return params;
  }
  return new URLSearchParams(await req.text().catch(() => ""));
}

/** client_id/secret from HTTP Basic or the body; checks the secret if the client has one. */
async function authenticateClient(req: Request, params: URLSearchParams) {
  let clientId = params.get("client_id");
  let clientSecret = params.get("client_secret");
  const basic = /^Basic\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  if (basic) {
    const decoded = Buffer.from(basic[1], "base64").toString("utf8");
    const i = decoded.indexOf(":");
    if (i > 0) {
      clientId = decodeURIComponent(decoded.slice(0, i));
      clientSecret = decodeURIComponent(decoded.slice(i + 1));
    }
  }
  if (!clientId) return null;
  const client = await db.connectorClient.findUnique({ where: { id: clientId } });
  if (!client) return null;
  if (client.clientSecretHash) {
    if (!clientSecret || !sameHash(sha256Hex(clientSecret), client.clientSecretHash)) return null;
  }
  return client;
}

function tokenResponse(accessToken: string, refreshToken: string) {
  return NextResponse.json(
    {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope: CONNECTOR_SCOPE,
    },
    { headers: NO_STORE }
  );
}

export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  if (!rateLimit(`connector:token:${ip}`, { limit: 60, windowMs: 15 * 60 * 1000 }).allowed) {
    return oauthError("invalid_request", "Too many requests. Try again later.", 429);
  }

  const params = await readParams(req);
  const client = await authenticateClient(req, params);
  if (!client) return oauthError("invalid_client", "Unknown client or wrong secret.", 401);

  const grantType = params.get("grant_type");
  const now = new Date();

  if (grantType === "authorization_code") {
    const code = params.get("code") ?? "";
    const verifier = params.get("code_verifier") ?? "";
    const redirectUri = params.get("redirect_uri") ?? "";
    const codeHash = sha256Hex(code);

    // Single use, even under a race: only the request that flips usedAt
    // from null gets to continue.
    const claimed = await db.connectorAuthCode.updateMany({
      where: { codeHash, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) return oauthError("invalid_grant", "Code is invalid, expired or already used.");

    const row = await db.connectorAuthCode.findUnique({ where: { codeHash } });
    if (!row || row.clientId !== client.id || row.redirectUri !== redirectUri) {
      return oauthError("invalid_grant", "Code was not issued to this client or redirect URI.");
    }
    if (!verifyPkceS256(verifier, row.codeChallenge)) {
      return oauthError("invalid_grant", "PKCE verification failed.");
    }
    if (!(await mayUseConnector(row.userId, row.organizationId))) {
      return oauthError("invalid_grant", "This account can no longer connect to this school.");
    }
    const user = await db.user.findUnique({ where: { id: row.userId }, select: { tokenVersion: true } });
    if (!user) return oauthError("invalid_grant", "Account not found.");

    const accessToken = newSecret("crc_at");
    const refreshToken = newSecret("crc_rt");
    await db.connectorGrant.create({
      data: {
        clientId: client.id,
        userId: row.userId,
        organizationId: row.organizationId,
        scope: row.scope,
        accessTokenHash: sha256Hex(accessToken),
        accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_MS),
        refreshTokenHash: sha256Hex(refreshToken),
        refreshExpiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
        userTokenVersion: user.tokenVersion,
      },
    });
    return tokenResponse(accessToken, refreshToken);
  }

  if (grantType === "refresh_token") {
    const oldHash = sha256Hex(params.get("refresh_token") ?? "");
    const grant = await db.connectorGrant.findUnique({
      where: { refreshTokenHash: oldHash },
      include: { user: { select: { tokenVersion: true } } },
    });
    if (
      !grant ||
      grant.clientId !== client.id ||
      grant.revokedAt ||
      grant.refreshExpiresAt <= now ||
      grant.user.tokenVersion !== grant.userTokenVersion
    ) {
      return oauthError("invalid_grant", "Refresh token is invalid or expired.");
    }
    if (!(await mayUseConnector(grant.userId, grant.organizationId))) {
      return oauthError("invalid_grant", "This account can no longer connect to this school.");
    }

    const accessToken = newSecret("crc_at");
    const refreshToken = newSecret("crc_rt");
    // Rotate only if nobody else rotated it first (same token used twice).
    const rotated = await db.connectorGrant.updateMany({
      where: { id: grant.id, refreshTokenHash: oldHash, revokedAt: null },
      data: {
        accessTokenHash: sha256Hex(accessToken),
        accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_MS),
        refreshTokenHash: sha256Hex(refreshToken),
        refreshExpiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      },
    });
    if (rotated.count !== 1) return oauthError("invalid_grant", "Refresh token was already used.");
    return tokenResponse(accessToken, refreshToken);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}
