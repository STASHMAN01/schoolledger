// Claude connector, step 3: matching and recording payments (docs/PLAN.md
// "Claude connector"). record_payment runs the same code as the Record
// payment screen (lib/billing/recordPayment.ts); matching follows Dylan's
// "flexible references" rule (lib/billing/paymentReference.ts): one clear
// match -> record, several or none -> ask, never guess.

import { z } from "zod";
import { db } from "@/lib/db";
import { formatMoneyCents } from "@/lib/money";
import { hasActiveAccess } from "@/lib/billing/access";
import { recordPayment } from "@/lib/billing/recordPayment";
import { chargeLabel } from "@/lib/billing/statementPdf";
import { matchPayment, normaliseReference, rememberReference } from "@/lib/billing/paymentReference";
import { schoolClock, schoolDateValue } from "@/lib/dailySummary";
import type { ConnectorContext } from "./server";
import type { ConnectorTool, ToolResult } from "./tools";

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const DAY_MS = 24 * 60 * 60 * 1000;

function text(t: string, data: Record<string, unknown>, isError = false): ToolResult {
  return { content: [{ type: "text", text: t }], structuredContent: data, ...(isError ? { isError } : {}) };
}
function json(data: Record<string, unknown>): ToolResult {
  return text(JSON.stringify(data, null, 2), data);
}
function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}
function parse<T extends z.ZodTypeAny>(schema: T, args: Record<string, unknown>): z.infer<T> | string {
  const r = schema.safeParse(args);
  return r.success ? r.data : r.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
}

/** Rand amount -> cents, refusing anything with more than 2 decimals. */
function toCents(amount: number): number | null {
  const cents = Math.round(amount * 100);
  if (Math.abs(cents - amount * 100) > 1e-6 || cents <= 0) return null;
  return cents;
}

async function outstandingCents(organizationId: string, childId: string) {
  const entries = await db.financialPlanEntry.findMany({
    where: { organizationId, childId, status: { in: ["OUTSTANDING", "PARTIALLY_PAID"] } },
    select: { amountDueCents: true, amountPaidCents: true },
  });
  return entries.reduce((s, e) => s + Math.max(0, e.amountDueCents - e.amountPaidCents), 0);
}

/** Earlier payments that look like this one: same reference + amount (any child, 60 days), or same child + amount within 3 days. */
async function possibleDuplicates(organizationId: string, p: { childId?: string; amountCents: number; date: Date; reference?: string }) {
  const refNorm = p.reference ? normaliseReference(p.reference) : "";
  const recent = await db.payment.findMany({
    where: {
      organizationId,
      amountCents: p.amountCents,
      date: { gte: new Date(p.date.getTime() - 60 * DAY_MS), lte: new Date(p.date.getTime() + 60 * DAY_MS) },
    },
    include: { child: { select: { firstName: true, lastName: true } }, receipt: { select: { number: true } } },
    orderBy: { date: "desc" },
    take: 100,
  });
  return recent.filter((r) => {
    const sameRef = refNorm.length >= 3 && r.reference && normaliseReference(r.reference) === refNorm;
    const sameChildNear = p.childId && r.childId === p.childId && Math.abs(r.date.getTime() - p.date.getTime()) <= 3 * DAY_MS;
    return sameRef || sameChildNear;
  });
}

const matchSchema = z.object({
  reference: z.string().trim().min(1).max(200),
  payerName: z.string().trim().max(200).optional(),
  amount: z.number().positive().max(1_000_000).optional(),
  date: DATE.optional(),
});

const matchPaymentTool: ConnectorTool = {
  name: "match_payment",
  title: "Match a payment",
  description:
    "Which child a bank payment is for, from its reference (and the payer's name if the bank notification shows it). " +
    "Matches the child's suggested reference, references used before for that child, and child/parent names. " +
    "Returns `clear` only when exactly one child fits; otherwise list the candidates and ASK the user. " +
    "With amount (and date), also flags payments already recorded that look the same.",
  inputSchema: {
    type: "object",
    properties: {
      reference: { type: "string", description: "The reference exactly as it appears on the bank notification." },
      payerName: { type: "string", description: "The payer's name from the notification, if shown." },
      amount: { type: "number", description: "Amount in rand, e.g. 1500 or 1500.50." },
      date: { type: "string", description: "Payment date, YYYY-MM-DD." },
    },
    required: ["reference"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: async (ctx, args) => {
    const input = parse(matchSchema, args);
    if (typeof input === "string") return fail(input);
    const org = await db.organization.findUnique({ where: { id: ctx.organizationId }, select: { currencyCode: true } });
    const money = (c: number) => formatMoneyCents(c, org?.currencyCode ?? "ZAR");
    const { candidates, clear } = await matchPayment(ctx.organizationId, input.reference, input.payerName);

    const out = await Promise.all(
      candidates.map(async (c) => ({
        childId: c.child.id,
        child: `${c.child.firstName} ${c.child.lastName}`,
        class: c.child.category.name,
        billingContact: c.child.parentName,
        match: c.strength,
        why: c.reasons,
        outstanding: money(await outstandingCents(ctx.organizationId, c.child.id)),
      }))
    );

    let duplicates: Record<string, unknown>[] = [];
    const cents = input.amount !== undefined ? toCents(input.amount) : null;
    if (cents) {
      const date = input.date ? schoolDateValue(input.date) : new Date();
      duplicates = (await possibleDuplicates(ctx.organizationId, { amountCents: cents, date, reference: input.reference })).map((d) => ({
        date: d.date.toISOString().slice(0, 10),
        child: `${d.child.firstName} ${d.child.lastName}`,
        amount: money(d.amountCents),
        reference: d.reference,
        receipt: d.receipt?.number ?? null,
      }));
    }

    return json({
      clear: clear ? { childId: clear.child.id, child: `${clear.child.firstName} ${clear.child.lastName}` } : null,
      advice: clear
        ? "One clear match. Confirm the child and amount with the user, then record_payment."
        : candidates.length
          ? "Not clear. Show the user these candidates and ask which child (or children) it's for."
          : "No match. Ask the user which child it's for (find_children can help).",
      candidates: out,
      ...(duplicates.length ? { alreadyRecordedLookalikes: duplicates } : {}),
    });
  },
};

const recordSchema = z.object({
  childId: z.string().min(1),
  amount: z.number().positive().max(1_000_000),
  date: DATE,
  method: z.enum(["EFT", "CASH", "CARD", "OTHER"]).default("EFT"),
  reference: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(2000).optional(),
  paymentType: z.string().trim().max(100).optional(),
  allowDuplicate: z.boolean().optional(),
});

const recordPaymentTool: ConnectorTool = {
  name: "record_payment",
  title: "Record a payment",
  description:
    "Records a payment in Crechely for one child, exactly like the Record payment screen: it pays the oldest " +
    "outstanding fees first, any extra becomes credit, and a receipt number is issued. Only call this after the " +
    "user has confirmed the child and amount. Refuses a payment that looks already recorded unless allowDuplicate " +
    "is true (only set it if the user says it really is a second payment). The reference is remembered for this " +
    "child so it matches automatically next time. To split one bank payment between siblings, record one payment " +
    "per child with the amounts the user gives.",
  inputSchema: {
    type: "object",
    properties: {
      childId: { type: "string", description: "From match_payment or find_children." },
      amount: { type: "number", description: "Amount in rand, e.g. 1500 or 1500.50." },
      date: { type: "string", description: "Date the money was paid, YYYY-MM-DD." },
      method: { type: "string", enum: ["EFT", "CASH", "CARD", "OTHER"], description: "Default EFT." },
      reference: { type: "string", description: "The bank reference as the parent used it." },
      notes: { type: "string" },
      paymentType: {
        type: "string",
        description: "Only for a one-time charge the payment is specifically for (e.g. 'Uniform', a trip). Leave out for fees.",
      },
      allowDuplicate: { type: "boolean", description: "Record even though a similar payment exists. Only if the user says so." },
    },
    required: ["childId", "amount", "date"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  run: async (ctx: ConnectorContext, args) => {
    const input = parse(recordSchema, args);
    if (typeof input === "string") return fail(input);

    const org = await db.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { currencyCode: true, timezone: true, subscriptionStatus: true, trialEndsAt: true, currentPeriodEnd: true },
    });
    if (!org) return fail("School not found.");
    if (!hasActiveAccess(org)) {
      return fail("This school is read-only because its subscription has ended, so nothing can be recorded. An admin can resubscribe under Settings > Billing.");
    }
    const money = (c: number) => formatMoneyCents(c, org.currencyCode);

    const cents = toCents(input.amount);
    if (!cents) return fail("Amount must be more than zero with at most 2 decimals.");
    const today = schoolClock(org.timezone).date;
    if (input.date > today) return fail(`The date ${input.date} is in the future (today is ${today}).`);

    const child = await db.child.findFirst({
      where: { id: input.childId, organizationId: ctx.organizationId, deletedAt: null },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!child) return fail("No child with that id. Use match_payment or find_children.");

    let targetPaymentTypeId: string | undefined;
    if (input.paymentType) {
      const types = await db.paymentType.findMany({
        where: { organizationId: ctx.organizationId, active: true, isRecurring: false, name: { contains: input.paymentType, mode: "insensitive" } },
        select: { id: true, name: true },
      });
      if (types.length !== 1) {
        return fail(
          types.length
            ? `"${input.paymentType}" matches several charges: ${types.map((t) => t.name).join(", ")}. Which one?`
            : `No one-time charge called "${input.paymentType}". Leave paymentType out for school fees.`
        );
      }
      targetPaymentTypeId = types[0].id;
    }

    const date = schoolDateValue(input.date);
    if (!input.allowDuplicate) {
      const dupes = await possibleDuplicates(ctx.organizationId, { childId: child.id, amountCents: cents, date, reference: input.reference });
      if (dupes.length) {
        const list = dupes
          .slice(0, 5)
          .map((d) => `${d.date.toISOString().slice(0, 10)}: ${money(d.amountCents)} for ${d.child.firstName} ${d.child.lastName}${d.reference ? ` (ref ${d.reference})` : ""}${d.receipt ? `, ${d.receipt.number}` : ""}`)
          .join("\n");
        return fail(`Not recorded: this looks already recorded.\n${list}\nAsk the user. If it really is another payment, call again with allowDuplicate: true.`);
      }
    }

    const result = await recordPayment(
      ctx.organizationId,
      ctx.userId,
      { childId: child.id, amountCents: cents, method: input.method, date, reference: input.reference, notes: input.notes, targetPaymentTypeId },
      { via: "Claude" }
    );
    const remembered = input.reference ? await rememberReference(ctx.organizationId, child.id, input.reference, ctx.userId) : false;

    const entries = await db.financialPlanEntry.findMany({
      where: { id: { in: result.allocatedLines.map((l) => l.entryId) } },
      select: { id: true, month: true, description: true, paymentType: { select: { name: true } } },
    });
    const paidTowards = result.allocatedLines.map((l) => {
      const e = entries.find((x) => x.id === l.entryId);
      return {
        charge: e ? chargeLabel({ month: e.month, description: e.description, paymentTypeName: e.paymentType.name }) : "a charge",
        amount: money(l.amountCents),
      };
    });

    return json({
      recorded: true,
      child: `${child.firstName} ${child.lastName}`,
      amount: money(cents),
      date: input.date,
      receipt: result.receipt.number,
      paidTowards,
      addedToCredit: result.remainingCents > 0 ? money(result.remainingCents) : null,
      creditBalanceNow: result.remainingCents > 0 ? money(result.creditAppliedCents) : undefined,
      outstandingNow: money(await outstandingCents(ctx.organizationId, child.id)),
      referenceRememberedForNextTime: remembered,
    });
  },
};

export const PAYMENT_TOOLS: ConnectorTool[] = [matchPaymentTool, recordPaymentTool];
