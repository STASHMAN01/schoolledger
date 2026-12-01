import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { allocateOldestFirst, statusForEntry } from "@/lib/billing/allocation";
import { nextReceiptNumber } from "@/lib/billing/receipt";

// Records one payment: oldest-first allocation, credit for any remainder,
// the school's next receipt number and the audit entry. Moved out of
// POST /payments (1 Dec 2026) so the Claude connector's record_payment
// runs exactly the same code as the Record payment screen. Callers check
// permissions and that the child belongs to the school first.

export type RecordPaymentInput = {
  childId: string;
  amountCents: number;
  method: "CASH" | "EFT" | "CARD" | "OTHER";
  date: Date;
  reference?: string;
  notes?: string;
  // A one-time PaymentType to target directly; omit for the general
  // oldest-first run across recurring charges.
  targetPaymentTypeId?: string;
};

export async function recordPayment(
  organizationId: string,
  userId: string,
  body: RecordPaymentInput,
  options: { via?: "Claude" } = {}
) {
  const targetPaymentTypeId = body.targetPaymentTypeId;
  const result = await db.$transaction(async (tx) => {
    // A specific one-time type (e.g. "Uniform") targets only that
    // type's own outstanding entry. Otherwise this is a general payment
    // and only runs against recurring-type entries (School Fees,
    // Aftercare) — it must never silently sweep up an unrelated
    // one-time charge like a Trip that the parent hasn't paid yet.
    const candidateEntries = await tx.financialPlanEntry.findMany({
      where: {
        organizationId,
        childId: body.childId,
        status: { in: ["OUTSTANDING", "PARTIALLY_PAID"] },
        ...(targetPaymentTypeId
          ? { paymentTypeId: targetPaymentTypeId }
          : { paymentType: { isRecurring: true } }),
      },
      orderBy: [{ year: "asc" }, { month: "asc" }],
    });

    const { lines, remainingCents } = allocateOldestFirst(candidateEntries, body.amountCents);

    const payment = await tx.payment.create({
      data: {
        organizationId,
        childId: body.childId,
        amountCents: body.amountCents,
        method: body.method,
        date: body.date,
        reference: body.reference,
        notes: body.notes,
        recordedByUserId: userId,
      },
    });

    for (const line of lines) {
      const entry = candidateEntries.find((e) => e.id === line.entryId)!;
      const newPaid = entry.amountPaidCents + line.amountCents;

      await tx.financialPlanEntry.update({
        where: { id: entry.id },
        data: {
          amountPaidCents: newPaid,
          status: statusForEntry(entry.amountDueCents, newPaid),
        },
      });

      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          financialPlanEntryId: entry.id,
          amountCents: line.amountCents,
        },
      });
    }

    let creditAppliedCents = 0;
    if (remainingCents > 0) {
      const credit = await tx.creditBalance.upsert({
        where: { childId: body.childId },
        create: { organizationId, childId: body.childId, amountCents: remainingCents },
        update: { amountCents: { increment: remainingCents } },
      });
      creditAppliedCents = credit.amountCents;
    }

    const receiptNumber = await nextReceiptNumber(tx, organizationId, body.date.getUTCFullYear());
    const receipt = await tx.receipt.create({
      data: { paymentId: payment.id, organizationId, number: receiptNumber },
    });

    return { payment, receipt, allocatedLines: lines, remainingCents, creditAppliedCents };
  });

  await logAudit({
    organizationId,
    userId,
    action: "payment.recorded",
    entityType: "Payment",
    entityId: result.payment.id,
    metadata: {
      childId: body.childId,
      amountCents: body.amountCents,
      receiptNumber: result.receipt.number,
      ...(options.via ? { via: options.via } : {}),
    },
  });

  return result;
}
