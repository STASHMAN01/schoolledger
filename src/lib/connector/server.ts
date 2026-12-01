// Claude connector: database-backed checks shared by the OAuth routes, the
// approval page and /api/mcp. See docs/PLAN.md "Claude connector".
//
// Who may connect (Dylan, 1 Dec 2026): owners/admins only (Role ADMIN, not
// a class profile, email verified), and only for a school that has the
// connector switched on. These are checked when the connection is
// approved AND again on every request, so demoting someone, switching the
// connector off, "log out everywhere" or deleting the school cuts access
// straight away.

import { db } from "@/lib/db";
import { publicBaseUrl } from "@/lib/applyLink";
import { CONNECTOR_SCOPE, sha256Hex } from "./core";

export function connectorIssuer(req: Request): string {
  return publicBaseUrl(new URL(req.url).origin);
}

export function mcpResourceUrl(issuer: string): string {
  return `${issuer}/api/mcp`;
}

export function protectedResourceMetadata(issuer: string) {
  return {
    resource: mcpResourceUrl(issuer),
    authorization_servers: [issuer],
    scopes_supported: [CONNECTOR_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Crechely",
  };
}

export function authorizationServerMetadata(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/connect/authorize`,
    token_endpoint: `${issuer}/api/connector/token`,
    registration_endpoint: `${issuer}/api/connector/register`,
    scopes_supported: [CONNECTOR_SCOPE],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
  };
}

/** Schools this user may connect Claude to, and whether each has it switched on. */
export async function connectableSchools(userId: string) {
  const memberships = await db.membership.findMany({
    where: {
      userId,
      role: "ADMIN",
      user: { isProfile: false, emailVerified: { not: null } },
      organization: { deletedAt: null },
    },
    select: {
      organization: { select: { id: true, name: true, claudeConnectorEnabled: true } },
    },
    orderBy: { organization: { name: "asc" } },
  });
  return memberships.map((m) => m.organization);
}

/** True if this user may (still) use the connector for this school. */
export async function mayUseConnector(userId: string, organizationId: string): Promise<boolean> {
  const schools = await connectableSchools(userId);
  return schools.some((s) => s.id === organizationId && s.claudeConnectorEnabled);
}

export type ConnectorContext = {
  grantId: string;
  userId: string;
  organizationId: string;
  organizationName: string;
  userName: string;
};

/**
 * Resolves "Authorization: Bearer <access token>" to the person and school
 * it acts for, or null if the token is missing, unknown, expired, revoked,
 * or the person/school no longer qualifies.
 */
export async function authenticateConnector(req: Request): Promise<ConnectorContext | null> {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return null;

  const grant = await db.connectorGrant.findUnique({
    where: { accessTokenHash: sha256Hex(match[1]) },
    include: {
      user: { select: { name: true, tokenVersion: true } },
      organization: { select: { name: true } },
    },
  });
  const now = new Date();
  if (!grant || grant.revokedAt || grant.accessExpiresAt <= now) return null;
  if (grant.user.tokenVersion !== grant.userTokenVersion) return null;
  if (!(await mayUseConnector(grant.userId, grant.organizationId))) return null;

  // "Last used" for the Connected apps list; at most once every 5 minutes
  // so a busy conversation doesn't write on every call.
  if (!grant.lastUsedAt || now.getTime() - grant.lastUsedAt.getTime() > 5 * 60 * 1000) {
    await db.connectorGrant
      .update({ where: { id: grant.id }, data: { lastUsedAt: now } })
      .catch((err) => console.error("[connector] lastUsedAt update failed", err));
  }

  return {
    grantId: grant.id,
    userId: grant.userId,
    organizationId: grant.organizationId,
    organizationName: grant.organization.name,
    userName: grant.user.name,
  };
}
