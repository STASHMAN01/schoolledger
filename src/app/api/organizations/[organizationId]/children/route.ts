import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { createChildFromRequest } from "@/lib/childWrite";
import { serializeChild, serializeChildForTeacher } from "@/lib/childView";

type Params = { params: Promise<{ organizationId: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId, role, assignedCategoryId, permissions } = await requireMembership(organizationId); // any member may view
    const canViewMoney = permissions.includes("VIEW_MONEY");

    let categoryId = req.nextUrl.searchParams.get("categoryId") ?? undefined;
    const includeArchived = req.nextUrl.searchParams.get("archived") === "true";

    // TEACHER is scoped to their one assigned class ("own class only" per
    // the plan) — this overrides whatever categoryId the client asked
    // for, it never widens it.
    if (role === "TEACHER") {
      if (!assignedCategoryId) {
        return NextResponse.json({ children: [] });
      }
      categoryId = assignedCategoryId;
    }

    // deletedAt (trashed, pending purge) is always excluded regardless of
    // the archived filter — same reasoning as categories.
    const children = await db.child.findMany({
      where: {
        organizationId,
        categoryId: categoryId || undefined,
        archived: includeArchived ? true : false,
        deletedAt: null,
      },
      // Guardian phones feed the "incomplete profile" badge (lib/childProfile.ts).
      include: { category: true, guardians: { select: { phone: true } } },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    });

    if (role === "TEACHER") {
      return NextResponse.json({ children: children.map((c) => serializeChildForTeacher(c)) });
    }

    const pendingRequests = await db.deletionRequest.findMany({
      where: {
        organizationId,
        targetType: "CHILD",
        status: "PENDING",
        targetId: { in: children.map((c) => c.id) },
      },
      include: { approvals: true },
    });
    const requestByChildId = new Map(pendingRequests.map((r) => [r.targetId, r]));

    return NextResponse.json({
      children: children.map((c) => {
        const request = requestByChildId.get(c.id);
        return {
          ...serializeChild(c, canViewMoney),
          deletionRequest: request
            ? {
                id: request.id,
                approvalsCount: request.approvals.length,
                approvedByMe: request.approvals.some((a) => a.userId === userId),
                requestedByMe: request.requestedByUserId === userId,
                reason: request.reason,
              }
            : null,
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId, role, assignedCategoryId, permissions } = await requireMembership(
      organizationId,
      "MANAGE_CHILDREN"
    );
    return await createChildFromRequest(
      organizationId,
      { userId, role, assignedCategoryId, permissions },
      await req.json()
    );
  } catch (err) {
    return handleApiError(err);
  }
}
