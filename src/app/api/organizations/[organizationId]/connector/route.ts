import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireMembership, TenantAccessError } from "@/lib/tenant";
import { logAudit } from "@/lib/audit";
import { handleApiError } from "@/lib/apiError";

// Settings > Claude: the per-school switch for the Claude connector
// (Dylan, 1 Dec 2026: owners/admins only, off by default).

type Params = { params: Promise<{ organizationId: string }> };

async function requireAdmin(organizationId: string) {
  const m = await requireMembership(organizationId, undefined, { allowWhenReadOnly: true });
  if (m.role !== "ADMIN") throw new TenantAccessError("Only owners and admins can manage the Claude connector.", 403);
  return m;
}

async function load(organizationId: string) {
  const [org, connections] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId }, select: { claudeConnectorEnabled: true } }),
    db.connectorGrant.count({ where: { organizationId, revokedAt: null, refreshExpiresAt: { gt: new Date() } } }),
  ]);
  return { enabled: org?.claudeConnectorEnabled ?? false, activeConnections: connections };
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    await requireAdmin(organizationId);
    return NextResponse.json(await load(organizationId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId } = await requireAdmin(organizationId);
    const body = z.object({ enabled: z.boolean() }).parse(await req.json());
    await db.organization.update({ where: { id: organizationId }, data: { claudeConnectorEnabled: body.enabled } });
    await logAudit({
      organizationId,
      userId,
      action: body.enabled ? "connector.switchedOn" : "connector.switchedOff",
      entityType: "Connector",
    });
    return NextResponse.json(await load(organizationId));
  } catch (err) {
    return handleApiError(err);
  }
}
