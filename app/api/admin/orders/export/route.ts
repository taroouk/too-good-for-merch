import { AWAITING_PAYMENT_WHERE, TO_FULFIL_WHERE } from "src/lib/admin/order-filters";
import { PaymentStatus, Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "src/lib/prisma";
import { getStaffUser } from "src/lib/admin/auth";
import { exportCents, exportDate } from "src/lib/admin/export-filters";
import { formatShippingAddress, orderItemExtras } from "src/lib/orders/display";

const EXPORT_LIMIT = 5000;

function csv(value: unknown) {
  const text = String(value ?? "");
  const safeText = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

export async function GET(req: Request) {
  // Authoritative, DB-backed check (role + blockedAt re-verified against
  // the database on every request) -- not the stale JWT `role` claim alone,
  // so a demoted or blocked admin can't keep exporting customer PII on an
  // unexpired session. See getAdminUser's own comment in src/lib/admin/auth.ts.
  const admin = await getStaffUser(); // ADMIN or the operations team (Fix List 7.10)
  if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const filter = (url.searchParams.get("status") ?? "all").toLowerCase();
  const filterWhere = filter === "to-fulfil" ? TO_FULFIL_WHERE : filter === "pending" ? AWAITING_PAYMENT_WHERE : undefined;
  const status = ["paid", "failed", "refunded"].includes(filter) ? { equals: filter.toUpperCase() as PaymentStatus } : undefined;
  const gte = exportDate(url.searchParams.get("from") ?? "", false);
  const lte = exportDate(url.searchParams.get("to") ?? "", true);
  const createdAt: Prisma.DateTimeFilter | undefined = gte || lte ? { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } : undefined;
  const minCents = exportCents(url.searchParams.get("minTotal") ?? "");
  const maxCents = exportCents(url.searchParams.get("maxTotal") ?? "");
  const totalCents: Prisma.IntFilter | undefined = minCents !== undefined || maxCents !== undefined
    ? { ...(minCents !== undefined ? { gte: minCents } : {}), ...(maxCents !== undefined ? { lte: maxCents } : {}) }
    : undefined;
  const where: Prisma.OrderWhereInput = {
    ...(filterWhere ?? {}),
    ...(status ? { paymentStatus: status } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(totalCents ? { totalCents } : {}),
    ...(q ? { OR: [{ orderNumber: { contains: q, mode: "insensitive" } }, { customerName: { contains: q, mode: "insensitive" } }, { customerPhone: { contains: q, mode: "insensitive" } }] } : {}),
  };
  const orders = await prisma.order.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: { items: true },
    take: EXPORT_LIMIT + 1,
  });
  const truncated = orders.length > EXPORT_LIMIT;
  if (truncated) orders.pop();
  const rows = [
    ["Order ID", "Order", "Order number", "Created", "Customer", "Email", "Phone", "Delivery address", "Items", "Currency", "Total", "Payment status", "Payment method", "Transaction ID", "Order status", "Sizes", "Courier", "Tracking number", "Shipped at"],
    ...orders.map((order) => [order.id, `#${order.displayNumber}`, order.orderNumber, order.createdAt.toISOString(), order.customerName, order.customerEmail, order.customerPhone, formatShippingAddress(order).join(", "), order.items.reduce((sum, item) => sum + item.quantity, 0), order.currency, (order.totalCents / 100).toFixed(2), order.paymentStatus, order.paymentMethod, order.paymobTransactionId, order.status, order.items.map((item) => `${item.quantity}x${orderItemExtras(item.preview).size ?? "?"}`).join(" "), order.carrier, order.trackingNumber, order.shippedAt?.toISOString() ?? ""]),
  ];
  const content = rows.map((row) => row.map(csv).join(",")).join("\r\n");
  return new NextResponse(content, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
      // The CSV is capped; tell the client (and make it visible in the
      // file itself via the header) rather than silently dropping rows.
      ...(truncated ? { "X-Export-Truncated": String(EXPORT_LIMIT) } : {}),
    },
  });
}
