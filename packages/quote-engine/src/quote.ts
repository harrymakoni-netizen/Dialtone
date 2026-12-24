// Totals and expiry (DIALTONE.md, section 3, "Totals").

import type { Inclusion, Quote } from "./contract.ts";

/** How many of the priced unit the job needs, as a fraction: [top, bottom]. Null if the size is unknown. */
function units({ basis, job }: Quote): [bigint, bigint] | null {
  const quantity = BigInt(job.quantity);
  switch (basis) {
    case "whole_job": return [1n, 1n];
    case "each": return [quantity, 1n];
    // The size is the size of one item, so two 3 metre gates are 6 metres.
    case "per_metre": return job.lengthMm === null ? null : [BigInt(job.lengthMm) * quantity, 1_000n];
    case "per_square_metre": return job.areaMm2 === null ? null : [BigInt(job.areaMm2) * quantity, 1_000_000n];
    default: return null;
  }
}

/** Amount times quantity in cents, rounded half up. Null if it cannot be worked out. */
export function subtotal(quote: Quote): number | null {
  const count = units(quote);
  if (quote.amountMinor === null || count === null) return null;
  const [top, bottom] = count;
  const cents = (BigInt(quote.amountMinor) * top * 2n + bottom) / (bottom * 2n);
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}

const settled = (value: Inclusion): boolean => value === "included" || value === "not_offered";

/** "complete" only when nothing is extra, unknown or missing. Anything else is a subtotal. */
export function totalStatus(quote: Quote): Quote["totalStatus"] {
  const complete = settled(quote.materials) && settled(quote.fitting) && settled(quote.transport)
    && quote.tax === "included" && subtotal(quote) !== null;
  return complete ? "complete" : "incomplete";
}

/** True only for a confirmed quote whose last day has not passed. */
export function isCurrent(quote: Quote, now: Date): boolean {
  return quote.confirmedAt !== null && quote.validUntil !== null && now.getTime() <= Date.parse(quote.validUntil);
}
