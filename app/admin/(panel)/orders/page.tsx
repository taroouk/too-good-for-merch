import Link from "next/link";
import { redirect } from "next/navigation";
import { OrderStatus, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "src/lib/prisma";
import PageHeader from "src/components/admin/ui/PageHeader";
import StatCard from "src/components/admin/ui/StatCard";
import Card from "src/components/admin/ui/Card";
import Badge from "src/components/admin/ui/Badge";
import Input, { Label } from "src/components/admin/ui/Input";
import SearchField from "src/components/admin/ui/SearchField";
import EmptyState from "src/components/admin/ui/EmptyState";
import Pagination, { getPageCount, pageHref } from "src/components/admin/ui/Pagination";
import { Table, Tbody, Td, Th, Thead } from "src/components/admin/ui/Table";
import TableCardSwitch from "src/components/admin/ui/TableCardSwitch";
import { buttonClass } from "src/components/admin/ui/Button";

import OrderSides from "src/components/admin/OrderSides";
import { AWAITING_PAYMENT_WHERE, TO_FULFIL_WHERE } from "src/lib/admin/order-filters";
import { adminNextStep, adminOrderState, parseShortOrderNumber, shortOrderNumber } from "src/lib/admin/order-state";
import { updateOrderStatusAction } from "src/actions/admin-order-actions";
import type { OrderStatusKey } from "src/lib/orders/status-flow";
import { ORDER_TOTAL_FILTER_HINT, orderTotalFilterLabel } from "src/lib/orders/display";

const PAGE_SIZE = 25;

function money(cents: number, currency: string) {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(cents / 100);
}

const FILTERS = ["all", "to-fulfil", "pending", "paid", "failed", "refunded"] as const;
const FILTER_LABELS: Record<(typeof FILTERS)[number], string> = { all: "All", "to-fulfil": "To fulfil", pending: "Not paid", paid: "Paid", failed: "Payment failed", refunded: "Refunded" };

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; from?: string; to?: string; minTotal?: string; maxTotal?: string; page?: string }>;
}) {
  const query = await searchParams;
  const q = (query.q ?? "").trim().slice(0, 120);
  const filter = (query.status ?? "all").toLowerCase();
  const from = query.from ?? "";
  const to = query.to ?? "";
  const minTotal = query.minTotal ?? "";
  const maxTotal = query.maxTotal ?? "";
  const page = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);

  // Same definitions as the dashboard tiles, so the numbers match (Fix List 7.1).
  const filterWhere: Prisma.OrderWhereInput | undefined = filter === "to-fulfil" ? TO_FULFIL_WHERE : filter === "pending" ? AWAITING_PAYMENT_WHERE : undefined;
  const statusWhere: Prisma.EnumPaymentStatusFilter | undefined = ["paid", "failed", "refunded"].includes(filter)
      ? { equals: filter.toUpperCase() as PaymentStatus }
      : undefined;
  const createdAtWhere: Prisma.DateTimeFilter | undefined = from || to
    ? {
        ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
        ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
      }
    : undefined;
  const minCents = Number(minTotal);
  const maxCents = Number(maxTotal);
  const totalCentsWhere: Prisma.IntFilter | undefined = minTotal || maxTotal
    ? {
        ...(minTotal && Number.isFinite(minCents) ? { gte: Math.round(minCents * 100) } : {}),
        ...(maxTotal && Number.isFinite(maxCents) ? { lte: Math.round(maxCents * 100) } : {}),
      }
    : undefined;
  const where: Prisma.OrderWhereInput = {
    ...(filterWhere ?? {}),
    ...(statusWhere ? { paymentStatus: statusWhere } : {}),
    ...(createdAtWhere ? { createdAt: createdAtWhere } : {}),
    ...(totalCentsWhere ? { totalCents: totalCentsWhere } : {}),
    ...(q ? { OR: [
      ...(parseShortOrderNumber(q) != null ? [{ displayNumber: parseShortOrderNumber(q) as number }] : []),
      { orderNumber: { contains: q, mode: "insensitive" } },
      { customerName: { contains: q, mode: "insensitive" } },
      { customerPhone: { contains: q, mode: "insensitive" } },
    ] } : {}),
  };

  const [orders, matchingCount, statusCounts, ...tileCounts] = await Promise.all([
    prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { items: true, notes: { select: { id: true } } } }),
    prisma.order.count({ where }),
    // Global counts, independent of the current filters -- an overview
    // that stays stable while the table below is filtered.
    prisma.order.groupBy({ by: ["status"], _count: true }),
    prisma.order.count({ where: AWAITING_PAYMENT_WHERE }),
    prisma.order.count({ where: TO_FULFIL_WHERE }),
  ]);
  const countByStatus = new Map(statusCounts.map((row) => [row.status, row._count]));
  const totalOrderCount = statusCounts.reduce((sum, row) => sum + row._count, 0);
  const paramsForPagination = { q, status: filter, from, to, minTotal, maxTotal };
  const hasActiveFilters = Boolean(q || filter !== "all" || from || to || minTotal || maxTotal);

  // A stale `?page=` (bookmarked, or left over after filters shrank the
  // result set) would otherwise render an empty table with a misleading
  // "no orders match" message even though earlier pages have results --
  // resolve it to the last real page instead of rendering that state.
  const pageCount = getPageCount(matchingCount, PAGE_SIZE);
  if (page > pageCount) {
    redirect(pageHref("/admin/orders", paramsForPagination, pageCount));
  }

  return (
    <main className="p-4 sm:p-7 xl:p-9">
      <div className="mx-auto max-w-7xl">
        <PageHeader
          eyebrow="Operations"
          title="Orders"
          subtitle="Search, filter, review, and export customer orders."
          actions={
            <a href={`/api/admin/orders/export?${new URLSearchParams({ status: filter, q, from, to, minTotal, maxTotal }).toString()}`} className={buttonClass({ variant: "outline" })}>
              Export CSV ↓
            </a>
          }
        />

        <section className="mt-7 grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 xl:grid-cols-7">
          <StatCard label="Total" value={totalOrderCount} tone="dark" />
          <StatCard label="Not paid" value={tileCounts[0]} tone="warning" />
          <StatCard label="To fulfil" value={tileCounts[1]} tone="success" />
          <StatCard label="In production" value={countByStatus.get(OrderStatus.IN_PRODUCTION) ?? 0} tone="info" />
          <StatCard label="Shipped" value={countByStatus.get(OrderStatus.SHIPPED) ?? 0} tone="info" />
          <StatCard label="Delivered" value={countByStatus.get(OrderStatus.COMPLETED) ?? 0} />
          <StatCard label="Cancelled" value={countByStatus.get(OrderStatus.CANCELLED) ?? 0} tone="danger" />
        </section>

        <Card className="mt-6" padded={false}>
          <form className="flex flex-col gap-3 border-b border-admin-border p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex max-w-xl flex-1 gap-2">
                <SearchField name="q" defaultValue={q} placeholder="Search order, customer, or phone…" />
                <input type="hidden" name="status" value={filter} />
                <button className={buttonClass()}>Search</button>
              </div>
              <div className="flex gap-2 overflow-x-auto">
                {FILTERS.map((item) => (
                  <Link
                    key={item}
                    href={`/admin/orders?status=${item}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                    className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold capitalize ${filter === item ? "bg-admin-ink text-white" : "bg-black/5 text-admin-muted"}`}
                  >
                    {FILTER_LABELS[item]}
                  </Link>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3 border-t border-admin-border pt-3">
              <Label>
                <span className="text-xs font-medium text-admin-muted">From</span>
                <Input type="date" name="from" defaultValue={from} className="mt-1 h-9 w-auto" />
              </Label>
              <Label>
                <span className="text-xs font-medium text-admin-muted">To</span>
                <Input type="date" name="to" defaultValue={to} className="mt-1 h-9 w-auto" />
              </Label>
              <Label>
                <span className="text-xs font-medium text-admin-muted">{orderTotalFilterLabel("Min")}</span>
                <Input type="number" step="0.01" min="0" name="minTotal" defaultValue={minTotal} placeholder="0.00" className="mt-1 h-9 w-28" />
              </Label>
              <Label>
                <span className="text-xs font-medium text-admin-muted">{orderTotalFilterLabel("Max")}</span>
                <Input type="number" step="0.01" min="0" name="maxTotal" defaultValue={maxTotal} placeholder="0.00" className="mt-1 h-9 w-28" />
              </Label>
              <button className={buttonClass({ variant: "outline", size: "sm" })}>Apply</button>
              {from || to || minTotal || maxTotal ? (
                <Link href={`/admin/orders?status=${filter}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className="text-sm font-semibold text-admin-faint underline">
                  Clear date/amount filters
                </Link>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-admin-faint">{ORDER_TOTAL_FILTER_HINT}</p>
          </form>

          <TableCardSwitch
            minWidth={1080}
            table={
              <Table minWidth={1080}>
                <Thead>
                  <tr>
                    <Th>Order</Th>
                    <Th>Customer</Th>
                    <Th>Date</Th>
                    <Th>Status</Th>
                    <Th align="right">Total</Th>
                    <Th align="right">Next step</Th>
                  </tr>
                </Thead>
                <Tbody>
                  {orders.map((order) => (
                    <tr key={order.id} className="transition hover:bg-black/[.018]">
                      <Td>
                        <Link href={`/admin/orders/${order.id}`} className="text-base font-semibold text-admin-ink hover:underline">{shortOrderNumber(order)}</Link>
                        <p className="mt-1 text-xs text-admin-faint">{order.items.length} item{order.items.length === 1 ? "" : "s"} · {order.notes.length} note{order.notes.length === 1 ? "" : "s"}</p>
                        <OrderSides items={order.items} />
                      </Td>
                      <Td>
                        <p className="font-medium text-admin-ink">{order.customerName ?? "No name"}</p>
                        <p className="mt-1 text-xs text-admin-faint">{order.customerPhone ?? order.customerEmail ?? "—"}</p>
                      </Td>
                      <Td className="text-admin-muted">{order.createdAt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</Td>
                      <Td><Badge tone={adminOrderState(stateInput(order)).tone}>{adminOrderState(stateInput(order)).word}</Badge></Td>
                      <Td align="right" className="font-semibold text-admin-ink">{money(order.totalCents, order.currency)}</Td>
                      <Td align="right"><NextStepButton order={order} /></Td>
                    </tr>
                  ))}
                </Tbody>
              </Table>
            }
            cards={
              <div className="divide-y divide-admin-border">
                {orders.map((order) => (
                  <Link key={order.id} href={`/admin/orders/${order.id}`} className="block px-4 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-base font-semibold text-admin-ink">{shortOrderNumber(order)}</p>
                        <p className="mt-1 text-xs text-admin-faint">{order.customerName ?? "No name"}</p>
                        <OrderSides items={order.items} />
                      </div>
                      <p className="shrink-0 font-semibold text-admin-ink">{money(order.totalCents, order.currency)}</p>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Badge tone={adminOrderState(stateInput(order)).tone}>{adminOrderState(stateInput(order)).word}</Badge>
                      <span className="text-xs text-admin-faint">{order.createdAt.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span>
                    </div>
                  </Link>
                ))}
              </div>
            }
          />

          {!orders.length ? (
            <EmptyState
              title={hasActiveFilters ? "No orders match your filters" : "No orders yet"}
              description={hasActiveFilters ? "Try widening your search or clearing a filter." : "Orders will show up here as customers check out."}
            />
          ) : null}
          {orders.length ? <Pagination page={page} pageSize={PAGE_SIZE} total={matchingCount} basePath="/admin/orders" params={paramsForPagination} /> : null}
        </Card>
      </div>
    </main>
  );
}

type ListOrder = { id: string; status: OrderStatus; paymentStatus: PaymentStatus; displayNumber: number; orderNumber: string };

function stateInput(order: ListOrder) {
  return { status: order.status as OrderStatusKey, paymentStatus: order.paymentStatus, displayNumber: order.displayNumber, orderNumber: order.orderNumber };
}

// Fix List 7.3: the one next step as a button. Shipping needs courier details, so it opens the order's shipping form.
function NextStepButton({ order }: { order: ListOrder }) {
  const next = adminNextStep(stateInput(order));
  if (!next) {
    return <Link href={`/admin/orders/${order.id}`} className={buttonClass({ variant: "outline", size: "sm" })}>Open</Link>;
  }
  if (next.kind === "ship") {
    return <Link href={`/admin/orders/${order.id}#shipping`} className={buttonClass({ size: "sm" })}>{next.label}</Link>;
  }
  return (
    <form action={updateOrderStatusAction}>
      <input type="hidden" name="id" value={order.id} />
      <input type="hidden" name="status" value={next.to} />
      <button type="submit" className={buttonClass({ size: "sm" })}>{next.label}</button>
    </form>
  );
}
