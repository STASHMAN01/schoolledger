import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { logAudit } from "@/lib/audit";
import { handleApiError } from "@/lib/apiError";
import { updateChildFromRequest } from "@/lib/childWrite";
import { serializeChild, serializeChildForTeacher } from "@/lib/childView";
import { PROFILE_VIEW_ENTITY_TYPE } from "@/lib/activityArea";
import { idHintsFor } from "@/lib/saIdHints";

type Params = { params: Promise<{ organizationId: string; childId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId } = await params;
    const { userId, role, assignedCategoryId, permissions } = await requireMembership(organizationId);

    const child = await db.child.findFirst({
      where: { id: childId, organizationId },
      include: {
        category: true,
        creditBalance: true,
        planEntries: {
          include: { paymentType: true },
          orderBy: [{ year: "asc" }, { month: "asc" }],
        },
        guardians: { orderBy: { createdAt: "asc" } },
      },
    });
    // Same "Not found" for a real mismatch and a TEACHER outside their own
    // class — never confirm a child exists in a class they can't see.
    if (!child || (role === "TEACHER" && child.categoryId !== assignedCategoryId)) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    // POPIA: record who opened this child's record (shown in the admin-only
    // Privacy log). At most once per person per child every 10 minutes, so
    // reloads and saves on the same page don't flood the log.
    const recent = await db.auditLog.findFirst({
      where: {
        organizationId,
        entityType: PROFILE_VIEW_ENTITY_TYPE,
        entityId: childId,
        userId,
        createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (!recent) {
      await logAudit({
        organizationId,
        userId,
        action: "child.profile.viewed",
        entityType: PROFILE_VIEW_ENTITY_TYPE,
        entityId: childId,
        metadata: { childName: `${child.firstName} ${child.lastName}` },
      });
    }

    // Teachers get the short version only (src/lib/childView.ts); the view
    // is still logged above.
    if (role === "TEACHER") {
      return NextResponse.json({ child: serializeChildForTeacher(child) });
    }

    // ID numbers are masked by default everywhere (see reveal-id/route.ts
    // for the audit-logged endpoint that returns the real value), and money
    // is blanked for anyone without VIEW_MONEY -- see src/lib/childView.ts.
    return NextResponse.json({
      child: serializeChild(child, permissions.includes("VIEW_MONEY")),
      // What the (unmasked) SA ID numbers say -- date of birth, sex -- for
      // the "fill in from the ID" prompts. Never the numbers themselves.
      idHints: idHintsFor(child, child.guardians),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId } = await params;
    const { userId, role, assignedCategoryId, permissions } = await requireMembership(
      organizationId,
      "MANAGE_CHILDREN"
    );

    const rawBody = await req.json();
    return await updateChildFromRequest(
      organizationId,
      childId,
      { userId, role, assignedCategoryId, permissions },
      rawBody,
      { preview: req.nextUrl.searchParams.get("preview") === "1" }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

// Archive, never hard-delete — same reasoning as categories: an accidental
// click must be recoverable, and a child's payment history must never
// disappear even after they leave the school.
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { organizationId, childId } = await params;
    const { userId, role, assignedCategoryId, permissions } = await requireMembership(
      organizationId,
      "MANAGE_CHILDREN"
    );

    const existing = await db.child.findFirst({
      where: { id: childId, organizationId },
    });
    if (!existing || (role === "TEACHER" && existing.categoryId !== assignedCategoryId)) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const child = await db.child.update({
      where: { id: childId },
      data: { archived: true },
    });

    await logAudit({
      organizationId,
      userId,
      action: "child.archived",
      entityType: "Child",
      entityId: child.id,
    });

    return NextResponse.json({ child: serializeChild(child, permissions.includes("VIEW_MONEY")) });
  } catch (err) {
    return handleApiError(err);
  }
}
