// Fix List 7.3 / 7.6: one plain status word per order and the single next step for the team. DB-free (unit tested).
import type { OrderStatusKey } from "../orders/status-flow";

export type AdminOrderLike = { status: OrderStatusKey; paymentStatus: string; displayNumber?: number | null; orderNumber: string };
export type StateTone = "neutral" | "warning" | "success" | "info" | "danger";

export function shortOrderNumber(order: { displayNumber?: number | null; orderNumber: string }): string {
  return order.displayNumber ? `#${order.displayNumber}` : order.orderNumber;
}

/** "#1042" or "1042" typed into the search box. */
export function parseShortOrderNumber(q: string): number | null {
  const m = /^#?\s*(\d{1,9})$/.exec(q.trim());
  return m ? Number(m[1]) : null;
}

export function adminOrderState(order: AdminOrderLike): { word: string; tone: StateTone } {
  if (order.status === "CANCELLED") return { word: "Cancelled", tone: "neutral" };
  if (order.paymentStatus === "REFUNDED") return { word: "Refunded", tone: "neutral" };
  if (order.paymentStatus === "FAILED") return { word: "Payment failed", tone: "danger" };
  if (order.paymentStatus !== "PAID") return { word: "Not paid", tone: "warning" };
  switch (order.status) {
    case "IN_PRODUCTION":
      return { word: "In production", tone: "info" };
    case "SHIPPED":
      return { word: "Shipped", tone: "info" };
    case "COMPLETED":
      return { word: "Delivered", tone: "success" };
    default:
      return { word: "Paid", tone: "success" };
  }
}

export type NextStep =
  | { kind: "status"; to: OrderStatusKey; label: string }
  | { kind: "ship"; label: string }
  | null;

/** The one button the team presses next. Shipping needs courier details, so it points at the shipping form. */
export function adminNextStep(order: AdminOrderLike): NextStep {
  if (order.status === "CANCELLED" || order.paymentStatus !== "PAID") return null;
  if (order.status === "PAID" || order.status === "NEW") return { kind: "status", to: "IN_PRODUCTION", label: "Start production" };
  if (order.status === "IN_PRODUCTION") return { kind: "ship", label: "Mark as shipped" };
  if (order.status === "SHIPPED") return { kind: "status", to: "COMPLETED", label: "Mark as delivered" };
  return null;
}

export const FULFILMENT_STEPS: Array<{ key: OrderStatusKey; label: string }> = [
  { key: "PAID", label: "Paid" },
  { key: "IN_PRODUCTION", label: "In production" },
  { key: "SHIPPED", label: "Shipped" },
  { key: "COMPLETED", label: "Delivered" },
];

/** How far along the four steps the order is (-1 = not paid yet). */
export function fulfilmentStepIndex(order: AdminOrderLike): number {
  if (order.paymentStatus !== "PAID" || order.status === "CANCELLED") return -1;
  const i = FULFILMENT_STEPS.findIndex((s) => s.key === order.status);
  return i < 0 ? 0 : i;
}

const ACTION_WORDS: Record<string, string> = {
  ORDER_STATUS_CHANGED: "Status changed",
  ADMIN_NOTE_ADDED: "Note added",
  ORDER_MARKED_PAID_MANUALLY: "Marked as paid by hand",
  ORDER_REFUNDED: "Refunded",
  ORDER_PARTIALLY_REFUNDED: "Partly refunded",
  PAYMENT_LINK_REGENERATED: "New payment link made",
  ORDER_REFUND_FAILED: "Refund failed",
  ORDER_SHIPPED: "Shipped",
  TRACKING_UPDATED: "Tracking updated",
  SHIPPED_EMAIL_RESENT: "Shipping email sent again",
  ORDER_CONFIRMATION_RESENT: "Order email sent again",
};

const STATUS_WORDS: Record<string, string> = {
  NEW: "Not paid",
  PAID: "Paid",
  IN_PRODUCTION: "In production",
  SHIPPED: "Shipped",
  COMPLETED: "Delivered",
  CANCELLED: "Cancelled",
  UNPAID: "Not paid",
  PENDING: "Payment pending",
  FAILED: "Payment failed",
  REFUNDED: "Refunded",
  // Email templates recorded in the timeline ("Email failed: order-shipped").
  "order-confirmation": "Order confirmation email",
  "order-shipped": "Shipping email",
};

/** Turns an audit code like ORDER_STATUS_CHANGED + IN_PRODUCTION into words. */
export function plainAuditAction(action: string): string {
  if (ACTION_WORDS[action]) return ACTION_WORDS[action];
  const words = action.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function plainValue(value: string | null | undefined): string {
  if (!value) return "";
  return STATUS_WORDS[value] ?? value;
}

/** "Fitted, Essentials 170 GSM, Black" from raw keys plus the fabric catalogue. */
export function readableItemName(
  item: { product: string; fabric: string; color: string },
  fabrics: Array<{ key: string; name: string; gsm: string }>,
): string {
  const title = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase());
  const fabric = fabrics.find((f) => f.key === item.fabric);
  const gsm = fabric?.gsm.match(/\d+\s*GSM/i)?.[0].toUpperCase().replace(/\s+/, " ");
  const fabricText = fabric ? `${title(fabric.name)}${gsm ? ` ${gsm}` : ""}` : title(item.fabric);
  return `${title(item.product)}, ${fabricText}, ${title(item.color)}`;
}
