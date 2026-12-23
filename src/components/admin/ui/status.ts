import { BespokeRequestStatus, OrderStatus, PaymentAttemptStatus, PaymentStatus } from "@prisma/client";
import type { BadgeTone } from "src/components/admin/ui/Badge";

export function paymentStatusTone(status: PaymentStatus): BadgeTone {
  if (status === PaymentStatus.PAID) return "success";
  if (status === PaymentStatus.FAILED) return "danger";
  if (status === PaymentStatus.REFUNDED) return "info";
  return "warning";
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: "Not paid",
  PAID: "Paid",
  IN_PRODUCTION: "In production",
  SHIPPED: "Shipped",
  COMPLETED: "Delivered",
  CANCELLED: "Cancelled",
};

export function orderStatusTone(status: OrderStatus): BadgeTone {
  if (status === OrderStatus.PAID) return "success";
  if (status === OrderStatus.IN_PRODUCTION) return "info";
  if (status === OrderStatus.SHIPPED) return "info";
  if (status === OrderStatus.COMPLETED) return "dark";
  if (status === OrderStatus.CANCELLED) return "danger";
  return "warning";
}

export function attemptStatusTone(status: PaymentAttemptStatus): BadgeTone {
  if (status === PaymentAttemptStatus.SUCCEEDED) return "success";
  if (status === PaymentAttemptStatus.FAILED) return "danger";
  return "warning";
}

export const BESPOKE_STATUS_LABELS: Record<BespokeRequestStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUOTED: "Quoted",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  CLOSED: "Closed",
};

export function bespokeStatusTone(status: BespokeRequestStatus): BadgeTone {
  if (status === BespokeRequestStatus.ACCEPTED) return "success";
  if (status === BespokeRequestStatus.QUOTED) return "info";
  if (status === BespokeRequestStatus.CONTACTED) return "warning";
  if (status === BespokeRequestStatus.DECLINED) return "danger";
  if (status === BespokeRequestStatus.CLOSED) return "dark";
  return "neutral";
}

// Allowed manual transitions, mirroring allowedStatusFlow in
// src/actions/admin-order-actions.ts.
export const BESPOKE_STATUS_FLOW: Record<BespokeRequestStatus, BespokeRequestStatus[]> = {
  NEW: [BespokeRequestStatus.CONTACTED, BespokeRequestStatus.DECLINED],
  CONTACTED: [BespokeRequestStatus.QUOTED, BespokeRequestStatus.DECLINED],
  QUOTED: [BespokeRequestStatus.ACCEPTED, BespokeRequestStatus.DECLINED],
  ACCEPTED: [BespokeRequestStatus.CLOSED],
  DECLINED: [BespokeRequestStatus.NEW],
  CLOSED: [],
};

/** Why a quote can't be saved in this status, or null when it can. */
export function bespokeQuoteBlocker(status: BespokeRequestStatus): string | null {
  if (status === BespokeRequestStatus.CLOSED) return "This request is closed, so its quote can't be changed.";
  if (status === BespokeRequestStatus.DECLINED) return "This request was declined. Move it back to New before quoting.";
  return null;
}
