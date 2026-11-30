import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { logAudit } from "@/lib/audit";
import { handleApiError } from "@/lib/apiError";
import { documentLabel } from "@/lib/documents";

type Params = { params: Promise<{ organizationId: string; childId: string; documentId: string }> };

// Remove a document from the child's file (wrong photo, replaced, ...).
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId, documentId } = await params;
    const { userId, role, assignedCategoryId } = await requireMembership(organizationId, "MANAGE_CHILDREN");
    const doc = await db.childDocument.findFirst({
      where: { id: documentId, organizationId, childId },
      select: { id: true, type: true, child: { select: { categoryId: true, firstName: true } } },
    });
    if (!doc || !doc.child || (role === "TEACHER" && doc.child.categoryId !== assignedCategoryId)) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    await db.childDocument.delete({ where: { id: doc.id } });
    await logAudit({
      organizationId,
      userId,
      action: "child.document.removed",
      entityType: "Child",
      entityId: childId,
      metadata: { childFirstName: doc.child.firstName, document: documentLabel(doc.type) },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

// Link a parent's ID that's on file but not attached to a parent (e.g. a
// parent uploaded it before the guardians were added from the birth
// certificate) to one of this child's guardians (Dylan, 30 Nov 2026).
const linkSchema = z.object({ guardianId: z.string().cuid() });

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId, documentId } = await params;
    const { userId, role, assignedCategoryId } = await requireMembership(organizationId, "MANAGE_CHILDREN");
    const body = linkSchema.parse(await req.json());
    const doc = await db.childDocument.findFirst({
      where: { id: documentId, organizationId, childId },
      select: { id: true, type: true, child: { select: { categoryId: true, firstName: true } } },
    });
    if (!doc || !doc.child || (role === "TEACHER" && doc.child.categoryId !== assignedCategoryId)) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    if (doc.type !== "GUARDIAN_ID") {
      return NextResponse.json({ error: "Only a parent/guardian ID can be linked to a parent." }, { status: 400 });
    }
    const guardian = await db.guardian.findFirst({
      where: { id: body.guardianId, childId, organizationId },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!guardian) return NextResponse.json({ error: "That parent/guardian isn't on file." }, { status: 400 });

    await db.childDocument.update({ where: { id: doc.id }, data: { guardianId: guardian.id } });
    await logAudit({
      organizationId,
      userId,
      action: "child.document.linked",
      entityType: "Child",
      entityId: childId,
      metadata: {
        childFirstName: doc.child.firstName,
        document: documentLabel(doc.type),
        guardian: `${guardian.firstName} ${guardian.lastName}`,
      },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
