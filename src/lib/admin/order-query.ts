import { PaymentStatus, Prisma } from "@prisma/client";
import { dateRangeFilter, exportCents } from "./export-filters";
import { AWAITING_PAYMENT_WHERE, TO_FULFIL_WHERE } from "./order-filters";
import { parseShortOrderNumber } from "./order-state";

export type OrderQuery = { q: string; status: string; from: string; to: string; minTotal: string; maxTotal: string };

// One filter for the orders list AND its CSV export, so the file always holds exactly the rows on the screen.
export function ordersWhere(query: OrderQuery): Prisma.OrderWhereInput {
  const { q, status } = query;
  // Same definitions as the dashboard tiles, so the numbers match (Fix List 7.1).
  const group = status === "to-fulfil" ? TO_FULFIL_WHERE : status === "pending" ? AWAITING_PAYMENT_WHERE : {};
  const createdAt = dateRangeFilter(query.from, query.to);
  const min = exportCents(query.minTotal);
  const max = exportCents(query.maxTotal);
  const number = parseShortOrderNumber(q);
  const contains = { contains: q, mode: "insensitive" as const };
  return {
    ...group,
    ...(["paid", "failed", "refunded"].includes(status) ? { paymentStatus: status.toUpperCase() as PaymentStatus } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(min !== undefined || max !== undefined ? { totalCents: { ...(min !== undefined ? { gte: min } : {}), ...(max !== undefined ? { lte: max } : {}) } } : {}),
    ...(q
      ? {
          OR: [
            ...(number != null ? [{ displayNumber: number }] : []),
            { orderNumber: contains },
            { customerName: contains },
            { customerPhone: contains },
            { customerEmail: contains },
            { user: { email: contains } },
          ],
        }
      : {}),
  };
}
