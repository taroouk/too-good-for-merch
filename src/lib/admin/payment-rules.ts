// Pure eligibility rules for the two money-affecting admin payment actions.
// DB-free so they can be unit tested (same pattern as access.ts).

export type PaymentRuleOrder = {
  paymentStatus: string;
  status: string;
  paymobTransactionId: string | null;
  totalCents: number;
  refundedCents?: number;
};

// Returns an error message, or null when the action is allowed.
export function markPaidBlocker(order: PaymentRuleOrder): string | null {
  if (order.paymentStatus === "PAID") return "This order is already marked as paid.";
  if (order.paymentStatus === "REFUNDED") return "A refunded order can't be marked as paid.";
  if (order.status === "CANCELLED") return "Reinstate the cancelled order before marking it paid.";
  return null;
}

export function refundBlocker(order: PaymentRuleOrder): string | null {
  if (order.paymentStatus === "REFUNDED") return "This order has already been refunded.";
  if (order.paymentStatus !== "PAID") return "Only paid orders can be refunded.";
  if (!order.paymobTransactionId) return "No Paymob transaction is recorded for this order, so it can't be refunded automatically. Refund it from the Paymob dashboard and add a note.";
  if (!Number.isSafeInteger(order.totalCents) || order.totalCents <= 0) return "The order amount is invalid.";
  return null;
}

/** What is still refundable: the total minus earlier partial refunds. */
export function refundableCents(order: { totalCents: number; refundedCents?: number }): number {
  return Math.max(0, order.totalCents - (order.refundedCents ?? 0));
}

// The amount typed in the refund form (whole currency units, e.g. "150" or "150.50"). Empty means everything that is left.
export function parseRefundAmount(raw: string, order: { totalCents: number; refundedCents?: number }): { ok: true; cents: number } | { ok: false; error: string } {
  const left = refundableCents(order);
  const text = raw.trim();
  if (!text) return left > 0 ? { ok: true, cents: left } : { ok: false, error: "Nothing is left to refund." };
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) return { ok: false, error: "Enter the refund amount as a number, for example 150 or 150.50." };
  const cents = Math.round(Number(text) * 100);
  if (cents <= 0) return { ok: false, error: "The refund amount must be more than zero." };
  if (cents > left) return { ok: false, error: `The refund can't be more than what is left (${(left / 100).toFixed(2)}).` };
  return { ok: true, cents };
}

/** Why a new payment link can't be made for this order, or null when it can. */
export function paymentLinkBlocker(order: { paymentStatus: string; status: string }): string | null {
  if (order.paymentStatus === "PAID" || order.paymentStatus === "REFUNDED") return "Paid orders cannot be retried.";
  if (order.status === "CANCELLED") return "This order is cancelled. Reinstate it before making a payment link.";
  return null;
}

export const MIN_REASON_LENGTH = 5;

export function reasonProblem(reason: string): string | null {
  return reason.trim().length < MIN_REASON_LENGTH ? `Give a reason (at least ${MIN_REASON_LENGTH} characters) — it's recorded in the audit log.` : null;
}

// The admin must retype the order number to confirm a money action; a stray
// click or a wrong tab can't trigger it.
export function confirmationMatches(typed: string, orderNumber: string): boolean {
  return typed.trim().toUpperCase() === orderNumber.trim().toUpperCase();
}
