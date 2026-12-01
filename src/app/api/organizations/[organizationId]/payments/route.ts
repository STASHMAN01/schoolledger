import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { recordPaymentSchema } from "@/lib/validation";
import { handleApiError } from "@/lib/apiError";
import { recordPayment } from "@/lib/billing/recordPayment";

type Params = { params: Promise<{ organizationId: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId } = await requireMembership(organizationId, "VIEW_MONEY");

    const method = req.nextUrl.searchParams.get("method") ?? undefined;
    const categoryId = req.nextUrl.searchParams.get("categoryId") ?? undefined;
    const childId = req.nextUrl.searchParams.get("childId") ?? undefined;

    const payments = await db.payment.findMany({
      where: {
        organizationId,
        method: method ? (method as "CASH" | "EFT" | "CARD" | "OTHER") : undefined,
        childId: childId || undefined,
        child: categoryId ? { categoryId } : undefined,
      },
      include: {
        child: { select: { id: true, firstName: true, lastName: true, categoryId: true } },
        recordedBy: { select: { id: true, name: true } },
        receipt: true,
        allocations: true,
      },
      orderBy: { date: "desc" },
      take: 200,
    });

    // Same "request → 2 admins approve → executed" flow as categories and
    // children (see DeletionControl.tsx) — voiding a payment is no longer
    // instant, so every payment row needs to know if it already has a
    // pending request against it.
    const pendingRequests = await db.deletionRequest.findMany({
      where: {
        organizationId,
        targetType: "PAYMENT",
        status: "PENDING",
        targetId: { in: payments.map((p) => p.id) },
      },
      include: { approvals: true },
    });
    const requestByPaymentId = new Map(pendingRequests.map((r) => [r.targetId, r]));

    return NextResponse.json({
      payments: payments.map((p) => {
        const request = requestByPaymentId.get(p.id);
        return {
          ...p,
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
    // Recording money movement is intentionally narrower than
    // categories/children management — MANAGER can organize the school but
    // does not record payments, per the original role spec.
    const { userId } = await requireMembership(organizationId, "RECORD_PAYMENTS");

    const body = recordPaymentSchema.parse(await req.json());

    const child = await db.child.findFirst({
      where: { id: body.childId, organizationId },
    });
    if (!child) {
      return NextResponse.json({ error: "Child not found." }, { status: 400 });
    }

    let targetPaymentTypeId: string | undefined;
    if (body.paymentTypeId) {
      const paymentType = await db.paymentType.findFirst({
        where: { id: body.paymentTypeId, organizationId },
      });
      if (!paymentType) {
        return NextResponse.json(
          { error: "Payment type not found." },
          { status: 400 }
        );
      }
      // Only a one-time type routes directly to its own entry — a
      // recurring type (School Fees) always goes through the general
      // oldest-first waterfall across all outstanding recurring entries,
      // per spec section 7.
      if (!paymentType.isRecurring) {
        targetPaymentTypeId = paymentType.id;
      }
    }

    const result = await recordPayment(organizationId, userId, {
      childId: body.childId,
      amountCents: body.amountCents,
      method: body.method,
      date: body.date,
      reference: body.reference,
      notes: body.notes,
      targetPaymentTypeId,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
