import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { handleApiError } from "@/lib/apiError";
import { loadConnectorSettings, requireConnectorAdmin } from "@/lib/connector/settings";

// Settings > Claude: the per-school switch for the Claude connector
// (Dylan, 1 Dec 2026: owners/admins only, off by default).

type Params = { params: Promise<{ organizationId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    await requireConnectorAdmin(organizationId);
    return NextResponse.json(await loadConnectorSettings(organizationId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId } = await requireConnectorAdmin(organizationId);
    const body = z.object({ enabled: z.boolean() }).parse(await req.json());
    await db.organization.update({ where: { id: organizationId }, data: { claudeConnectorEnabled: body.enabled } });
    await logAudit({
      organizationId,
      userId,
      action: body.enabled ? "connector.switchedOn" : "connector.switchedOff",
      entityType: "Connector",
    });
    return NextResponse.json(await loadConnectorSettings(organizationId));
  } catch (err) {
    return handleApiError(err);
  }
}
