import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { handleApiError } from "@/lib/apiError";
import { loadConnectorSettings, requireConnectorAdmin } from "@/lib/connector/settings";

// Settings > Claude > Connected apps: disconnect one connection for good.
// Its tokens stop working at once; reconnecting needs a new approval.

type Params = { params: Promise<{ organizationId: string; grantId: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId, grantId } = await params;
    const { userId } = await requireConnectorAdmin(organizationId);
    const revoked = await db.connectorGrant.updateMany({
      where: { id: grantId, organizationId, revokedAt: null },
      data: { revokedAt: new Date(), revokedByUserId: userId },
    });
    if (revoked.count === 1) {
      await logAudit({ organizationId, userId, action: "connector.disconnected", entityType: "Connector", entityId: grantId });
    }
    return NextResponse.json(await loadConnectorSettings(organizationId));
  } catch (err) {
    return handleApiError(err);
  }
}
