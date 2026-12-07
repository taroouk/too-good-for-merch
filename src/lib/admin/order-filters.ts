// Fix List 7.1: one definition per count, so the dashboard tiles, the warning banner and the orders list always agree.
import { BespokeRequestStatus, OrderStatus, PaymentStatus, type Prisma } from "@prisma/client";

/** Paid and not shipped yet: the team still has to make and send these. */
export const TO_FULFIL_WHERE: Prisma.OrderWhereInput = {
  paymentStatus: PaymentStatus.PAID,
  status: { in: [OrderStatus.NEW, OrderStatus.PAID, OrderStatus.IN_PRODUCTION] },
  shippedAt: null,
};

/** Not paid yet and not cancelled. */
export const AWAITING_PAYMENT_WHERE: Prisma.OrderWhereInput = {
  paymentStatus: { in: [PaymentStatus.UNPAID, PaymentStatus.PENDING] },
  status: { not: OrderStatus.CANCELLED },
};

/** Bespoke requests nobody has replied to yet. */
export const BESPOKE_WAITING_WHERE: Prisma.BespokeRequestWhereInput = { status: BespokeRequestStatus.NEW };
