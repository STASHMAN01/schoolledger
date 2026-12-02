// Stationery: the pure parts (no database), so pages can use them too.
// See src/lib/stationery.ts and docs/PLAN.md "Stationery".

// ---------------------------------------------------------------- pure parts

export type ListItem = { id: string; name: string; quantity: number; notes: string | null; removedAt: Date | null };
export type DeliveredLine = { itemId: string; quantity: number };

export type ItemProgress = { itemId: string; name: string; notes: string | null; needed: number; brought: number; missing: number };

/** Per item on the list: how many were asked for, brought (across all drop-offs) and still missing. */
export function itemProgress(items: ListItem[], lines: DeliveredLine[]): ItemProgress[] {
  const brought = new Map<string, number>();
  for (const l of lines) brought.set(l.itemId, (brought.get(l.itemId) ?? 0) + l.quantity);
  return items
    .filter((i) => !i.removedAt)
    .map((i) => {
      const b = brought.get(i.id) ?? 0;
      return { itemId: i.id, name: i.name, notes: i.notes, needed: i.quantity, brought: b, missing: Math.max(0, i.quantity - b) };
    });
}

export type FeeStatus = "PAID" | "PART_PAID" | "NOT_PAID" | "CANCELLED";

/** Fee status without amounts, for teachers (who never see money). */
export function feeStatus(entry: { status: string; amountDueCents: number; amountPaidCents: number } | null): FeeStatus | null {
  if (!entry) return null;
  if (entry.status === "CANCELLED") return "CANCELLED";
  if (entry.amountPaidCents >= entry.amountDueCents) return "PAID";
  return entry.amountPaidCents > 0 ? "PART_PAID" : "NOT_PAID";
}

export const FEE_STATUS_LABEL: Record<FeeStatus, string> = {
  PAID: "Fee paid",
  PART_PAID: "Fee part paid",
  NOT_PAID: "Fee not paid yet",
  CANCELLED: "Fee cancelled",
};

/** The "still missing" lines for an email or a list: "2 x Glue stick (Pritt 43g)". */
export function missingLines(progress: ItemProgress[]): string[] {
  return progress
    .filter((p) => p.missing > 0)
    .map((p) => `${p.missing} x ${p.name}${p.notes ? ` (${p.notes})` : ""}`);
}

/**
 * A pasted list, one item per line: "2 x Glue stick (Pritt 43g)",
 * "Crayons x 2", "- 1 A4 flip file", "Scissors". Text in brackets becomes
 * the brand/notes. Blank lines and headings ending in ":" are skipped.
 */
export function parseStationeryText(text: string): { name: string; quantity: number; notes: string | null }[] {
  const out: { name: string; quantity: number; notes: string | null }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim().replace(/^[-*•\u2022]+\s*/, "").replace(/^\d+[.)]\s+/, "");
    if (!line || line.endsWith(":")) continue;
    let quantity = 1;
    const front = /^(\d{1,3})\s*(?:x|×)?\s+(.+)$/i.exec(line);
    const back = /^(.+?)\s*(?:x|×)\s*(\d{1,3})$/i.exec(line);
    if (front) {
      quantity = Number(front[1]);
      line = front[2];
    } else if (back) {
      quantity = Number(back[2]);
      line = back[1];
    }
    let notes: string | null = null;
    const bracket = /^(.*?)\s*\((.+)\)\s*$/.exec(line);
    if (bracket && bracket[1].trim()) {
      line = bracket[1];
      notes = bracket[2].trim();
    }
    const name = line.trim();
    if (name) out.push({ name: name.slice(0, 200), quantity: Math.min(Math.max(quantity, 1), 100), notes: notes?.slice(0, 300) ?? null });
  }
  return out;
}
