// Settings > Claude helpers shared by the connector settings routes.

import { db } from "@/lib/db";
import { requireMembership, TenantAccessError } from "@/lib/tenant";

/** Owners/admins only (Dylan, 1 Dec 2026). Allowed while read-only, like other settings reads. */
export async function requireConnectorAdmin(organizationId: string) {
  const m = await requireMembership(organizationId, undefined, { allowWhenReadOnly: true });
  if (m.role !== "ADMIN") throw new TenantAccessError("Only owners and admins can manage the Claude connector.", 403);
  return m;
}

export async function loadConnectorSettings(organizationId: string) {
  const [org, grants] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId }, select: { claudeConnectorEnabled: true } }),
    db.connectorGrant.findMany({
      where: { organizationId, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        lastUsedAt: true,
        client: { select: { name: true } },
        user: { select: { name: true } },
      },
    }),
  ]);
  return {
    enabled: org?.claudeConnectorEnabled ?? false,
    activeConnections: grants.length,
    connections: grants.map((g) => ({
      id: g.id,
      app: g.client.name,
      person: g.user.name,
      connectedAt: g.createdAt.toISOString(),
      lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
    })),
  };
}
