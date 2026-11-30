"use client";

// One line under an ID number field, live as it's typed (lib/saId.ts):
// what a valid SA ID number says, or a nudge when 13 digits don't check
// out. Nothing for birth certificate / passport numbers.
import { describeSaId, parseSaId, saIdProblem } from "@/lib/saId";

export function SaIdHint({ value, note }: { value: string; note?: string }) {
  const info = parseSaId(value);
  if (info) {
    return (
      <p className="text-xs text-success">
        SA ID: {describeSaId(info)}
        {note ? ` — ${note}` : ""}
      </p>
    );
  }
  const problem = saIdProblem(value);
  return problem ? <p className="text-xs text-danger">{problem}</p> : null;
}
