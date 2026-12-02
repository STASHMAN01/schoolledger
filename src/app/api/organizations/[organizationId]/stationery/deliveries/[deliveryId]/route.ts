import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { logAudit } from "@/lib/audit";
import { deleteObject } from "@/lib/storage";

// Delete a drop-off recorded by mistake, with its photos. Admins only:
// these records are the school's evidence if a parent disputes them.

type Params = { params: Promise<{ organizationId: string; deliveryId: string }> };

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { organizationId, deliveryId } = await params;
    const who = await requireMembership(organizationId, "VIEW_CENTRE");
    if (who.role !== "ADMIN") return NextResponse.json({ error: "Only an admin can delete a drop-off." }, { status: 403 });
    const delivery = await db.stationeryDelivery.findFirst({
      where: { id: deliveryId, organizationId },
      include: { photos: { select: { id: true, key: true } }, child: { select: { firstName: true, lastName: true } } },
    });
    if (!delivery) return NextResponse.json({ ok: true });
    for (const p of delivery.photos) await deleteObject(p.key);
    await db.$transaction([
      db.storedFile.deleteMany({ where: { id: { in: delivery.photos.map((p) => p.id) } } }),
      db.stationeryDelivery.delete({ where: { id: delivery.id } }),
    ]);
    await logAudit({
      organizationId,
      userId: who.userId,
      action: "stationery.dropOffDeleted",
      entityType: "Child",
      entityId: delivery.childId,
      metadata: { name: `${delivery.child.firstName} ${delivery.child.lastName}`, date: delivery.date.toISOString().slice(0, 10), photos: delivery.photos.length },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
