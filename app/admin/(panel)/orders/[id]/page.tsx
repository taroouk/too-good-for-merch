import { ADMIN_TIME_ZONE } from "src/lib/admin/dates";
import { adminReviewNotice, DUPLICATE_DESIGN_ACTION } from "src/lib/orders/duplicate-review";
import { duplicateReviewIdsFor } from "src/lib/orders/duplicate-review-db";
import DetailsPopover from "src/components/admin/ui/DetailsPopover";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OrderStatus } from "@prisma/client";
import { prisma } from "src/lib/prisma";
import {
  addAdminNoteAction,
  updateOrderStatusAction,
} from "src/actions/admin-order-actions";
import AdminToast from "src/components/admin/AdminToast";
import { markOrderPaidManuallyAction, refundOrderAction, resendOrderConfirmationAction } from "src/actions/admin-payment-actions";
import { generateRetryPaymentLinkAction } from "src/actions/admin-system-actions";
import CopyLinkField from "src/components/admin/CopyLinkField";
import RetryLinkButton from "src/components/admin/RetryLinkButton";
import { markPaidBlocker, paymentLinkBlocker, refundableCents, refundBlocker } from "src/lib/admin/payment-rules";
import { availableStatusChanges, orderTransitionProblem, type OrderStatusKey } from "src/lib/orders/status-flow";
import { markOrderShippedAction, resendShippedEmailAction, updateTrackingAction } from "src/actions/admin-shipping-actions";
import {
  formatExchangeRate,
  formatShippingAddress,
  formatMoney,
  isNewPricingModel,
  orderItemExtras,
  itemDisplayCurrency,
  orderPaymentBreakdown,
  orderUsdSurcharges,
  resolveOrderMockupIds,
  orderArtworkLayers,
} from "src/lib/orders/display";
import { placementLabel } from "src/pricing/placements";
import Breadcrumbs from "src/components/admin/ui/Breadcrumbs";
import Card from "src/components/admin/ui/Card";
import Badge from "src/components/admin/ui/Badge";
import EmptyState from "src/components/admin/ui/EmptyState";
import ConfirmSubmitButton from "src/components/admin/ui/ConfirmSubmitButton";
import { buttonClass } from "src/components/admin/ui/Button";
import { paymentStatusTone } from "src/components/admin/ui/status";
import { getFabricCatalog } from "src/lib/catalog";
import { getStaffUser, requireStaff } from "src/lib/admin/auth";
import DownloadAllButton, { type DownloadFile } from "src/components/admin/DownloadAllButton";
import { fileDownloadUrl, fileViewUrl, safeDownloadName } from "src/lib/admin/file-links";
import {
  FULFILMENT_STEPS,
  adminNextStep,
  adminOrderState,
  fulfilmentStepIndex,
  plainAuditAction,
  plainValue,
  readableItemName,
  shortOrderNumber,
} from "src/lib/admin/order-state";

type AdminOrderDetailsPageProps = {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{ notice?: string }>;
};

const money = formatMoney;
const shipField = "h-10 w-full rounded-lg border border-admin-border-strong px-3 text-sm outline-none focus:border-admin-ink";

function formatDateTime(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: ADMIN_TIME_ZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function placementsText(placements: unknown): string {
  if (Array.isArray(placements)) {
    const validPlacements = placements.filter(
      (placement): placement is string => typeof placement === "string",
    );

    if (validPlacements.length > 0) {
      return validPlacements.map((placement) => placementLabel(placement as Parameters<typeof placementLabel>[0])).join(", ");
    }
  }

  return "Saved";
}

export default async function AdminOrderDetailsPage({
  params,
  searchParams,
}: AdminOrderDetailsPageProps) {
  // The layout is not re-run on client-side navigation, so the page authorises the request itself.
  await requireStaff();
  const { id } = await params;
  const query = await searchParams;

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      user: {
        select: {
          email: true,
          phone: true,
        },
      },
      build: {
        include: {
          // Only used as a fallback for orders placed before OrderItem.preview
          // snapshotted these pointers (see resolveOrderMockupIds below) --
          // never treat this live BuildDraft state as authoritative for a
          // paid order.
          draft: { select: { aiMockupId: true } },
        },
      },
      items: {
        include: {
          // Only url/fileName/mimeType are read below -- the full row also
          // carries artworkData (up to 10MB of raw artwork bytes per item),
          // which this page never renders and which would otherwise be
          // pulled into the RSC payload on every order-detail view.
          asset: { select: { url: true, fileName: true, mimeType: true } },
        },
      },
      notes: {
        orderBy: {
          createdAt: "desc",
        },
        include: {
          author: {
            select: {
              email: true,
            },
          },
        },
      },
      auditLogs: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { admin: { select: { email: true } } },
      },
    },
  });

  if (!order) {
    notFound();
  }

  const flowState = { status: order.status as OrderStatusKey, paymentStatus: order.paymentStatus as string };
  const nextStatuses = availableStatusChanges(flowState);
  const shippable = orderTransitionProblem(flowState, "SHIPPED") === null;
  const refundLeft = refundableCents(order);

  // See src/lib/orders/display.ts for the reasoning behind these two.
  const isNewOrder = isNewPricingModel(order);
  const itemCurrency = itemDisplayCurrency(order);
  // P1-8: prefer the purchase-time mockup snapshot on each item's preview over the live (mutable) BuildDraft
  // pointers. A bag checkout puts several items on one order, so production sees every item's artworks and mockups.
  const itemProduction = order.items.map((item, index) => {
    const ids = resolveOrderMockupIds(item.preview, index === 0 ? order.build?.draft : null);
    return {
      key: item.id,
      heading: order.items.length > 1 ? `Item ${index + 1}: ${item.quantity} × ${item.product.toLowerCase()} · ${item.color.toLowerCase()}` : null,
      // Multi-artwork orders: every artwork with its placement and position, as frozen at checkout.
      layers: orderArtworkLayers(item.preview),
      mockupCards: [
        { id: ids.aiMockupId, title: "Mockup — front", note: "The front preview shown to the customer." },
        { id: ids.backAiMockupId, title: "Mockup — back", note: "The back preview shown to the customer." },
      ].filter((card): card is { id: string; title: string; note: string } => Boolean(card.id)),
    };
  });
  const allLayerAssetIds = [...new Set(itemProduction.flatMap((entry) => entry.layers.map((layer) => layer.assetId)))];
  const printLayerAssets = allLayerAssetIds.length
    ? await prisma.asset.findMany({
        where: { id: { in: allLayerAssetIds } },
        select: { id: true, url: true, fileName: true },
      })
    : [];
  const printLayerAssetById = new Map(printLayerAssets.map((asset) => [asset.id, asset]));
  // P3-21d: a payment-currency breakdown that reconciles exactly, plus the
  // canonical USD tax/shipping snapshot reported alongside it (never summed
  // into it -- see src/lib/orders/display.ts).
  const breakdown = orderPaymentBreakdown(order);
  // Independent of the (last 50) audit list shown below: the order's own duplicate-payment entry is looked up directly, and the
  // payment-facts rule is used as a second source, so later audit entries can never hide the warning.
  const [duplicateEntry, duplicateDerived] = await Promise.all([
    prisma.adminAuditLog.findFirst({ where: { orderId: order.id, action: DUPLICATE_DESIGN_ACTION }, orderBy: { createdAt: "desc" }, select: { metadata: true } }),
    duplicateReviewIdsFor(order.userId, [order]).then((ids) => ids.has(order.id)),
  ]);
  const duplicateNotice = adminReviewNotice(order, duplicateEntry, duplicateDerived);
  const usdSurcharges = orderUsdSurcharges(order.items[0]?.preview); // order-level tax/shipping live on the first item

  const fabrics = await getFabricCatalog();
  // Money actions (refund, mark paid by hand) are ADMIN only; the operations team does not see them (Fix List 7.10).
  const isAdmin = (await getStaffUser())?.role === "ADMIN";
  const number = shortOrderNumber(order);
  const stateInput = { status: order.status as OrderStatusKey, paymentStatus: order.paymentStatus, displayNumber: order.displayNumber, orderNumber: order.orderNumber };
  const state = adminOrderState(stateInput);
  const nextStep = adminNextStep(stateInput);
  const stepIndex = fulfilmentStepIndex(stateInput);
  const orderPath = `/admin/orders/${order.id}`;
  // Fix List 7.5: every print file of the order, with a clear name, for Download / Download all.
  const printFiles: DownloadFile[] = itemProduction.flatMap((entry, index) =>
    entry.layers.flatMap((layer) => {
      const asset = printLayerAssetById.get(layer.assetId);
      if (!asset?.url) return [];
      const ext = asset.fileName.includes(".") ? asset.fileName.slice(asset.fileName.lastIndexOf(".")) : "";
      return [{ url: fileDownloadUrl(asset.url), name: safeDownloadName(`${number}-item${index + 1}-${placementLabel(layer.placement)}${ext}`) }];
    }),
  );
  // Fix List 7.6: the timeline shows every change, in plain words: who, what, when.
  const timeline = [
    { key: "created", what: "Order placed", detail: "", who: order.customerName ?? "Customer", when: order.createdAt },
    ...(order.paidAt ? [{ key: "paid", what: "Payment received", detail: "", who: order.paymobTransactionId ? "Paymob" : "Recorded by hand", when: order.paidAt }] : []),
    ...order.auditLogs.map((log) => ({
      key: log.id,
      what: plainAuditAction(log.action),
      detail: log.previousValue && log.newValue ? `${plainValue(log.previousValue)} → ${plainValue(log.newValue)}` : log.newValue ? plainValue(log.newValue) : "",
      who: log.admin?.email ?? "Team",
      when: log.createdAt,
    })),
  ].sort((a, b) => b.when.getTime() - a.when.getTime());

  return (
    <main className="px-4 py-10">
      <AdminToast message={query.notice} />
      <div className="mx-auto max-w-7xl">
        <Breadcrumbs items={[{ label: "Orders", href: "/admin/orders" }, { label: number }]} />
        {duplicateNotice ? (
          <div role="alert" className={`mt-5 rounded-2xl border p-5 text-sm ${duplicateNotice.unresolved ? "border-amber-300 bg-amber-50 text-amber-900" : "border-black/10 bg-white text-admin-ink"}`}>
            <p className="font-semibold">
              {duplicateNotice.unresolved ? "Possible duplicate payment: do not produce before review." : "A duplicate design payment was flagged on this order (kept as a record)."}
            </p>
            <p className="mt-1">
              This design was also paid on{" "}
              {duplicateNotice.otherOrderId ? (
                <Link href={`/admin/orders/${duplicateNotice.otherOrderId}`} className="font-semibold underline">{duplicateNotice.otherOrderNumber ?? "another order"}</Link>
              ) : (
                duplicateNotice.otherOrderNumber ?? "another order"
              )}
              . Both payments are recorded as received.{" "}
              {duplicateNotice.unresolved
                ? "The customer sees \"Payment received — under review\" until the order is moved on, cancelled or refunded. Decide on a refund of one payment outside this page; nothing was refunded or cancelled automatically."
                : "The audit entry and the admin note stay on record."}
            </p>
          </div>
        ) : null}

        <Card className="mb-8">
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <div>
              <p className="text-sm text-admin-faint">Created {formatDateTime(order.createdAt)}</p>
              <h1 className="mt-1 ui-page-title font-semibold text-admin-ink">Order {number}</h1>
              <p className="mt-1 text-xs text-admin-faint">Payment reference {order.orderNumber}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Badge tone={state.tone}>{state.word}</Badge>
              {order.paymentStatus === "PAID" && order.refundedCents > 0 ? <Badge tone="info">Partly refunded</Badge> : null}
            </div>
          </div>

          {/* Fix List 7.6: big step buttons. Done steps get a tick; the next step is the black button. */}
          {stepIndex >= 0 ? (
            <ol className="mt-6 grid gap-2 sm:grid-cols-4" aria-label="Order steps">
              {FULFILMENT_STEPS.map((step, i) => {
                const done = i <= stepIndex;
                const isNext = i === stepIndex + 1 && nextStep;
                return (
                  <li key={step.key}>
                    {isNext && nextStep?.kind === "status" ? (
                      <form action={updateOrderStatusAction}>
                        <input type="hidden" name="id" value={order.id} />
                        <input type="hidden" name="status" value={nextStep.to} />
                        <button type="submit" className="flex h-14 w-full items-center justify-center rounded-xl bg-black text-sm font-semibold uppercase tracking-wide text-white">
                          {step.label}
                        </button>
                      </form>
                    ) : isNext && nextStep?.kind === "ship" ? (
                      <a href="#shipping" className="flex h-14 w-full items-center justify-center rounded-xl bg-black text-sm font-semibold uppercase tracking-wide text-white">
                        {step.label}
                      </a>
                    ) : (
                      <span className={`flex h-14 w-full items-center justify-center rounded-xl border text-sm font-semibold uppercase tracking-wide ${done ? "border-black text-admin-ink" : "border-admin-border text-admin-faint"}`}>
                        {done ? "✓ " : ""}{step.label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="mt-5 text-sm text-admin-muted">{state.word === "Not paid" ? "Waiting for the customer to pay. Production starts after payment." : `This order is ${state.word.toLowerCase()}.`}</p>
          )}
        </Card>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <section className="space-y-6">
            <Card title="Order items" subtitle={isNewOrder ? "Item prices are shown in USD, the canonical pricing currency." : undefined}>
              <div className="space-y-4">
                {order.items.length > 0 ? (
                  order.items.map((item) => {
                    const extras = orderItemExtras(item.preview);
                    const itemMockups = resolveOrderMockupIds(item.preview, order.build?.draft);
                    // The ordered garment, front and back. Without mockups (older orders): the uploaded
                    // artwork, else the saved artwork.
                    const mockupViews = [
                      { label: "Front", id: itemMockups.aiMockupId },
                      { label: "Back", id: itemMockups.backAiMockupId },
                    ].flatMap((view) => (view.id ? [{ label: view.label, src: `/api/mockups/${view.id}/file`, alt: `Mockup ${view.label.toLowerCase()}` }] : []));
                    const thumbs = mockupViews.length
                      ? mockupViews
                      : item.asset?.url
                        ? [{ label: "Artwork", src: item.asset.url, alt: item.asset.fileName }]
                        : extras.savedArtworkId
                          ? [{ label: "Artwork", src: `/api/artworks/${extras.savedArtworkId}/file`, alt: "Saved artwork" }]
                          : [];
                    return (
                    <div key={item.id} className="rounded-2xl border border-admin-border p-5">
                      <div className="flex flex-col gap-5 sm:flex-row">
                        <div className="flex shrink-0 flex-wrap gap-3">
                          {thumbs.length ? (
                            thumbs.map((thumb) => (
                              <a key={thumb.src} href={fileViewUrl(thumb.src, `${number}-${thumb.label}`, orderPath)} className="block text-center">
                                <span className="flex h-36 w-28 items-center justify-center rounded-2xl bg-admin-canvas">
                                  <img src={thumb.src} alt={thumb.alt} className="h-full w-full rounded-2xl object-contain" />
                                </span>
                                <span className="mt-1 block text-xs font-semibold uppercase tracking-wide text-admin-faint">{thumb.label}</span>
                              </a>
                            ))
                          ) : (
                            <span className="flex h-36 w-28 items-center justify-center rounded-2xl bg-admin-canvas text-xs text-admin-faint">No artwork</span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-col justify-between gap-3 sm:flex-row">
                            <div>
                              <p className="text-lg font-semibold text-admin-ink">{readableItemName(item, fabrics)}</p>
                            </div>
                            <p className="text-xl font-semibold text-admin-ink">{money(item.totalCents, itemCurrency)}</p>
                          </div>

                          <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 text-sm sm:grid-cols-3 [&_p]:break-words">
                            <div>
                              <p className="text-xs uppercase tracking-wide text-admin-faint">Size</p>
                              <p className="mt-1 text-base font-bold text-admin-ink">{extras.size ?? <span className="text-sm font-medium text-amber-700">Not recorded</span>}</p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-admin-faint">Quantity</p>
                              <p className="mt-1 font-semibold text-admin-ink">{item.quantity}</p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-admin-faint">Unit price</p>
                              <p className="mt-1 font-semibold text-admin-ink">{money(item.unitPriceCents, itemCurrency)}</p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-admin-faint">Placement</p>
                              <p className="mt-1 font-semibold text-admin-ink">{placementsText(item.placements)}</p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-admin-faint">Artwork</p>
                              {item.asset?.url ? (
                                <span className="mt-1 flex flex-wrap gap-2">
                                  <Link href={fileViewUrl(item.asset.url, item.asset.fileName, orderPath)} className={buttonClass({ variant: "outline", size: "sm" })}>View</Link>
                                  <a href={fileDownloadUrl(item.asset.url)} download={safeDownloadName(item.asset.fileName)} className={buttonClass({ size: "sm" })}>Download</a>
                                </span>
                              ) : extras.savedArtworkId ? (
                                <span className="mt-1 flex flex-wrap gap-2">
                                  <Link href={fileViewUrl(`/api/artworks/${extras.savedArtworkId}/file`, `${number}-artwork`, orderPath)} className={buttonClass({ variant: "outline", size: "sm" })}>View</Link>
                                  <a href={fileDownloadUrl(`/api/artworks/${extras.savedArtworkId}/file`)} download={`${number}-artwork`} className={buttonClass({ size: "sm" })}>Download</a>
                                </span>
                              ) : (
                                <p className="mt-1 font-semibold text-admin-ink">No file</p>
                              )}
                            </div>
                          </div>

                          {extras.notes ? (
                            <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
                              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Customer notes</p>
                              <p className="mt-1 whitespace-pre-wrap text-amber-950">{extras.notes}</p>
                            </div>
                          ) : null}

                          {item.asset ? (
                            <div className="mt-5 rounded-xl bg-admin-canvas p-4 text-sm">
                              <p className="font-semibold text-admin-ink">{item.asset.fileName}</p>
                              <p className="mt-1 text-admin-muted">{item.asset.mimeType ?? "Unknown file type"}</p>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    );
                  })
                ) : (
                  <EmptyState title="No items found" />
                )}
              </div>
            </Card>

            {printFiles.length ? (
              <Card title="Print files" subtitle="The files the team prints from." actions={<DownloadAllButton files={printFiles} />}>
                <p className="text-sm text-admin-muted">{printFiles.length} file{printFiles.length === 1 ? "" : "s"} for this order. Each one also has its own Download button below.</p>
              </Card>
            ) : null}

            {itemProduction.filter((entry) => entry.layers.length > 0).map((entry) => (
              <Card key={`layers-${entry.key}`} title={entry.heading ? `Print artworks · ${entry.heading}` : "Print artworks"} subtitle="Every artwork on this order, with its placement and position as approved at checkout.">
                <div className="grid gap-4 sm:grid-cols-2">
                  {entry.layers.map((layer) => {
                    const asset = printLayerAssetById.get(layer.assetId);
                    return (
                      <div key={layer.placement} className="flex gap-4 rounded-2xl border border-admin-border p-4 text-sm">
                        <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-xl bg-admin-canvas text-xs text-admin-faint">
                          {asset?.url ? (
                            <img src={asset.url} alt={asset.fileName} className="h-full w-full rounded-xl object-contain" />
                          ) : (
                            "No file"
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-admin-ink">{placementLabel(layer.placement)}</p>
                          <p className="mt-1 truncate text-admin-muted">{asset?.fileName ?? layer.assetId}</p>
                          <p className="mt-2 text-xs text-admin-faint">
                            Offset x {layer.x.toFixed(3)}, y {layer.y.toFixed(3)} · scale {layer.scale.toFixed(2)} · rotation {layer.rotation.toFixed(1)}°
                          </p>
                          {asset?.url ? (
                            <span className="mt-3 flex flex-wrap gap-2">
                              <a href={fileDownloadUrl(asset.url)} download={safeDownloadName(`${number}-${placementLabel(layer.placement)}`)} className={buttonClass({ className: "h-11 px-5" })}>
                                Download
                              </a>
                              <Link href={fileViewUrl(asset.url, asset.fileName, orderPath)} className={buttonClass({ variant: "outline" })}>View</Link>
                            </span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            ))}

            {itemProduction.filter((entry) => entry.mockupCards.length).map((entry) => (
              <Card key={`mockups-${entry.key}`} title={entry.heading ? `Mockups · ${entry.heading}` : "Mockups"}>
                <div className="grid gap-4 sm:grid-cols-2">
                  {entry.mockupCards.map((card) => (
                    <div key={card.id} className="overflow-hidden rounded-2xl border border-admin-border">
                      <a href={fileViewUrl(`/api/mockups/${card.id}/file`, `${number}-${card.title}`, orderPath)} className="flex h-56 items-center justify-center bg-admin-canvas">
                        <img src={`/api/mockups/${card.id}/file`} alt={card.title} className="h-full w-full object-contain" />
                      </a>
                      <div className="p-4 text-xs">
                        <p className="font-semibold text-admin-ink">{card.title}</p>
                        <p className="mt-1 text-admin-faint">{card.note}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            ))}

            <Card title="Timeline" subtitle="Every change to this order: who, what and when.">
              <ol className="space-y-3">
                {timeline.map((entry) => (
                  <li key={entry.key} className="flex flex-col justify-between gap-2 rounded-xl border border-admin-border p-4 text-sm sm:flex-row sm:items-center">
                    <div>
                      <p className="font-semibold text-admin-ink">{entry.what}</p>
                      {entry.detail ? <p className="mt-1 text-xs text-admin-faint">{entry.detail}</p> : null}
                    </div>
                    <p className="text-xs text-admin-faint">{entry.who} · {formatDateTime(entry.when)}</p>
                  </li>
                ))}
              </ol>
            </Card>

            <Card title="Administrative actions" subtitle="Internal notes are visible to admins only.">
              <form action={addAdminNoteAction} className="space-y-4">
                <input type="hidden" name="id" value={order.id} />
                <textarea
                  name="body"
                  required
                  placeholder="Add an internal note for the team..."
                  className="min-h-28 w-full rounded-2xl border border-admin-border-strong bg-white p-4 text-sm outline-none focus:border-admin-ink"
                />
                <button type="submit" className={buttonClass()}>Add note</button>
              </form>

              <div className="mt-6 space-y-3">
                {order.notes.length > 0 ? (
                  order.notes.map((note) => (
                    <div key={note.id} className="rounded-xl border border-admin-border p-4">
                      <p className="text-sm leading-6 text-admin-muted">{note.body}</p>
                      <p className="mt-3 text-xs text-admin-faint">{note.author?.email ?? "Admin"} · {formatDateTime(note.createdAt)}</p>
                    </div>
                  ))
                ) : (
                  <EmptyState title="No internal notes yet" />
                )}
              </div>

              <Link href={`/admin/orders/${order.id}/design`} className={buttonClass({ variant: "outline", className: "mt-6 w-full" })}>
                Open ordered design
              </Link>
            </Card>
          </section>

          <aside className="space-y-6">
            <Card title="Customer info">
              <div className="space-y-4 text-sm">
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Name</p>
                  <p className="mt-1 font-semibold text-admin-ink">{order.customerName ?? "No name"}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Email</p>
                  <p className="mt-1 font-semibold text-admin-ink">{order.customerEmail ?? order.user?.email ?? "No email"}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Phone</p>
                  <p className="mt-1 font-semibold text-admin-ink">{order.customerPhone ?? order.user?.phone ?? "No phone"}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Delivery address</p>
                  {formatShippingAddress(order).length ? (
                    <p className="mt-1 font-semibold text-admin-ink">
                      {formatShippingAddress(order).map((line) => (
                        <span key={line} className="block">{line}</span>
                      ))}
                    </p>
                  ) : (
                    <p className="mt-1 font-semibold text-admin-ink">No address</p>
                  )}
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Billing address</p>
                  {order.billingSameAsShipping === false && order.billingAddressLine1 ? (
                    <p className="mt-1 font-semibold text-admin-ink">
                      {[order.billingAddressLine1, order.billingAddressLine2, order.billingCity, order.billingRegion, order.billingPostalCode, order.billingCountry]
                        .filter((line): line is string => Boolean(line && line.trim()))
                        .map((line, i) => (
                          <span key={`${i}-${line}`} className="block">{line}</span>
                        ))}
                    </p>
                  ) : (
                    <p className="mt-1 font-semibold text-admin-ink">Same as delivery</p>
                  )}
                </div>
              </div>
            </Card>

            <Card title="Pricing breakdown">
              <div className="space-y-3 text-sm">
                {isNewOrder ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-admin-faint">Canonical order total</span>
                      <span className="text-lg font-semibold text-admin-ink">{money(order.canonicalTotalUsdCents as number, "USD")}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-admin-faint">Payment amount</span>
                      <span className="font-medium text-admin-ink">{money(order.totalCents, order.currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-admin-faint">Payment currency</span>
                      <span className="font-medium text-admin-ink">{order.currency}</span>
                    </div>
                    {order.exchangeRateUsed != null ? (
                      <div className="flex justify-between">
                        <span className="text-admin-faint">Exchange rate</span>
                        <span className="font-medium text-admin-ink">1 USD = {formatExchangeRate(order.exchangeRateUsed)} {order.currency}</span>
                      </div>
                    ) : null}
                    {order.exchangeRateAt != null ? (
                      <div className="flex justify-between">
                        <span className="text-admin-faint">Rate applied</span>
                        <span className="font-medium text-admin-ink">{formatDateTime(order.exchangeRateAt)}</span>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-admin-faint">Payment amount</span>
                      <span className="text-lg font-semibold text-admin-ink">{money(order.totalCents, order.currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-admin-faint">Payment currency</span>
                      <span className="font-medium text-admin-ink">{order.currency}</span>
                    </div>
                    <p className="pt-1 text-xs text-admin-faint">Canonical USD pricing was not recorded for this order.</p>
                  </>
                )}

                <div className="border-t border-admin-border pt-3">
                  <div className="flex justify-between">
                    <span className="text-admin-faint">Subtotal</span>
                    <span className="font-medium text-admin-ink">{money(breakdown.subtotalCents, order.currency)}</span>
                  </div>
                  <div className="mt-2 flex justify-between">
                    <span className="text-admin-faint">Tax + shipping</span>
                    <span className="font-medium text-admin-ink">{money(breakdown.surchargeCents, order.currency)}</span>
                  </div>
                  {usdSurcharges.taxUsdCents != null || usdSurcharges.shippingUsdCents != null ? (
                    <p className="mt-2 text-xs text-admin-faint">
                      Recorded at checkout (canonical USD): tax{" "}
                      {usdSurcharges.taxUsdCents != null ? money(usdSurcharges.taxUsdCents, "USD") : "not recorded"},
                      shipping{" "}
                      {usdSurcharges.shippingUsdCents != null
                        ? money(usdSurcharges.shippingUsdCents, "USD")
                        : "not recorded"}
                      .
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-admin-faint">
                      Tax and shipping were not recorded separately for this order.
                    </p>
                  )}
                </div>

                <div className="border-t border-admin-border pt-3">
                  <div className="flex justify-between">
                    <span className="font-semibold text-admin-ink">Total</span>
                    <span className="text-xl font-semibold text-admin-ink">{money(breakdown.totalCents, order.currency)}</span>
                  </div>
                </div>
              </div>
            </Card>

            <Card title="Payment information">
              <div className="space-y-4 text-sm">
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Payment status</p>
                  <div className="mt-1"><Badge tone={paymentStatusTone(order.paymentStatus)}>{plainValue(order.paymentStatus)}</Badge></div>
                </div>
                {order.paymentStatus === "PAID" && order.refundedCents > 0 ? (
                  <div>
                    <p className="text-xs uppercase tracking-wide text-admin-faint">Refunded so far</p>
                    <p className="mt-1 font-semibold text-admin-ink">{money(order.refundedCents, order.currency)} of {money(order.totalCents, order.currency)}</p>
                  </div>
                ) : null}
                {isAdmin && !paymentLinkBlocker(order) ? (
                  <div>
                    <p className="mb-1 text-xs uppercase tracking-wide text-admin-faint">Payment link</p>
                    {order.paymentUrl ? (
                      <>
                        <CopyLinkField url={order.paymentUrl} label="Payment link" />
                        <p className="mb-2 text-xs leading-5 text-admin-faint">Send this to the customer. Paymob links stop working after a while: make a new one if it no longer opens.</p>
                      </>
                    ) : (
                      <p className="mb-2 text-xs text-admin-faint">No payment link yet.</p>
                    )}
                    <form action={generateRetryPaymentLinkAction}>
                      <input type="hidden" name="orderId" value={order.id} />
                      <input type="hidden" name="returnTo" value={orderPath} />
                      <RetryLinkButton />
                    </form>
                  </div>
                ) : null}
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Paymob intention</p>
                  <p className="mt-1 break-all font-semibold text-admin-ink">{order.paymobIntentionId ?? "Not available"}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Paymob order</p>
                  <p className="mt-1 break-all font-semibold text-admin-ink">{order.paymobOrderId ?? "Not available"}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-admin-faint">Transaction</p>
                  <p className="mt-1 break-all font-semibold text-admin-ink">{order.paymobTransactionId ?? "Not available"}</p>
                </div>
                {order.paymentStatus === "PAID" ? (
                  <div>
                    <p className="text-xs uppercase tracking-wide text-admin-faint">Confirmation email</p>
                    <p className="mt-1 font-semibold text-admin-ink">{order.confirmationEmailSentAt ? `Sent ${formatDateTime(order.confirmationEmailSentAt)}` : "Not sent"}</p>
{isAdmin ? (
                    <form action={resendOrderConfirmationAction} className="mt-2">
                      <input type="hidden" name="id" value={order.id} />
                      <button className={buttonClass({ variant: "outline", size: "sm" })}>{order.confirmationEmailSentAt ? "Resend email" : "Send email"}</button>
                    </form>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {isAdmin && (!markPaidBlocker(order) || !refundBlocker(order)) ? (
                <div className="mt-5 space-y-3 border-t border-admin-border pt-5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-admin-faint">Money actions</p>
                  {!markPaidBlocker(order) ? (
                    <DetailsPopover className="rounded-xl border border-admin-border p-3">
                      <summary className="cursor-pointer text-sm font-semibold text-admin-ink">Mark as paid manually</summary>
                      <form action={markOrderPaidManuallyAction} className="mt-3 space-y-3">
                        <input type="hidden" name="id" value={order.id} />
                        <p className="text-xs leading-5 text-admin-faint">For money received outside Paymob (bank transfer, cash) or a payment Paymob confirmed but the webhook missed. Paymob is not contacted.</p>
                        <input name="reason" required minLength={5} maxLength={500} placeholder="Reason (required)" className="h-10 w-full rounded-lg border border-admin-border-strong px-3 text-sm outline-none focus:border-admin-ink" />
                        <input name="reference" maxLength={120} placeholder="Payment reference (optional)" className="h-10 w-full rounded-lg border border-admin-border-strong px-3 text-sm outline-none focus:border-admin-ink" />
                        <input name="confirmOrderNumber" required autoComplete="off" placeholder={`Type ${order.orderNumber} to confirm`} className="h-10 w-full rounded-lg border border-admin-border-strong px-3 text-sm outline-none focus:border-admin-ink" />
                        <ConfirmSubmitButton variant="primary" size="sm" className="w-full" confirmMessage={`Mark ${order.orderNumber} as PAID without a Paymob payment?`}>Mark as paid</ConfirmSubmitButton>
                      </form>
                    </DetailsPopover>
                  ) : null}
                  {!refundBlocker(order) ? (
                    <DetailsPopover className="rounded-xl border border-red-200 p-3">
                      <summary className="cursor-pointer text-sm font-semibold text-red-700">Refund payment</summary>
                      <form action={refundOrderAction} className="mt-3 space-y-3">
                        <input type="hidden" name="id" value={order.id} />
                        <p className="text-xs leading-5 text-admin-faint">Sends money back through Paymob for transaction {order.paymobTransactionId}. Up to {money(refundLeft, order.currency)} can be refunded. A part refund keeps the order active; refunding everything closes it. This moves real money and can&apos;t be undone from here.</p>
                        <label className="block text-xs font-medium text-admin-muted">
                          Amount to refund ({order.currency})
                          <input name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" max={(refundLeft / 100).toFixed(2)} required defaultValue={(refundLeft / 100).toFixed(2)} className="mt-1 h-10 w-full rounded-lg border border-admin-border-strong px-3 text-sm text-admin-ink outline-none focus:border-admin-ink" />
                        </label>
                        <input name="reason" required minLength={5} maxLength={500} placeholder="Reason (required)" className="h-10 w-full rounded-lg border border-admin-border-strong px-3 text-sm outline-none focus:border-admin-ink" />
                        <input name="confirmOrderNumber" required autoComplete="off" placeholder={`Type ${order.orderNumber} to confirm`} className="h-10 w-full rounded-lg border border-admin-border-strong px-3 text-sm outline-none focus:border-admin-ink" />
                        <ConfirmSubmitButton size="sm" className="w-full" confirmMessage={`Send the refund for ${order.orderNumber} through Paymob? Check the amount first: this moves real money.`}>Refund via Paymob</ConfirmSubmitButton>
                      </form>
                    </DetailsPopover>
                  ) : null}
                </div>
              ) : null}
            </Card>

            {shippable || order.shippedAt ? (
              <div id="shipping" className="scroll-mt-6"><Card title="Shipping" subtitle={order.shippedAt ? `Shipped ${formatDateTime(order.shippedAt)}` : "Enter the courier details to ship this order. The customer is emailed automatically."}>
                {shippable ? (
                  <form action={markOrderShippedAction} className="space-y-3">
                    <input type="hidden" name="id" value={order.id} />
                    <input name="carrier" required minLength={2} maxLength={60} placeholder="Courier (e.g. Bosta, Aramex)" className={shipField} />
                    <input name="trackingNumber" maxLength={80} placeholder="Tracking number" className={shipField} />
                    <input name="trackingUrl" type="url" maxLength={500} placeholder="Tracking link (optional, https://…)" className={shipField} />
                    <button type="submit" className={buttonClass({ className: "w-full" })}>Mark as shipped</button>
                  </form>
                ) : (
                  <div className="space-y-4 text-sm">
                    <div>
                      <p className="text-xs uppercase tracking-wide text-admin-faint">Courier</p>
                      <p className="mt-1 font-semibold text-admin-ink">{order.carrier ?? "—"}</p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-admin-faint">Tracking number</p>
                      <p className="mt-1 break-all font-semibold text-admin-ink">{order.trackingNumber ?? "—"}</p>
                    </div>
                    {order.trackingUrl ? (
                      <a href={order.trackingUrl} target="_blank" rel="noreferrer" className="block break-all text-sm font-semibold underline">{order.trackingUrl}</a>
                    ) : null}
                    {order.status === OrderStatus.SHIPPED ? (
                      <DetailsPopover className="rounded-xl border border-admin-border p-3">
                        <summary className="cursor-pointer text-sm font-semibold text-admin-ink">Edit tracking</summary>
                        <form action={updateTrackingAction} className="mt-3 space-y-3">
                          <input type="hidden" name="id" value={order.id} />
                          <input name="carrier" required defaultValue={order.carrier ?? ""} maxLength={60} className={shipField} aria-label="Courier" />
                          <input name="trackingNumber" defaultValue={order.trackingNumber ?? ""} maxLength={80} className={shipField} aria-label="Tracking number" />
                          <input name="trackingUrl" type="url" defaultValue={order.trackingUrl ?? ""} maxLength={500} className={shipField} aria-label="Tracking link" />
                          <button type="submit" className={buttonClass({ variant: "outline", size: "sm", className: "w-full" })}>Save tracking</button>
                        </form>
                      </DetailsPopover>
                    ) : null}
                    <form action={resendShippedEmailAction}>
                      <input type="hidden" name="id" value={order.id} />
                      <button className={buttonClass({ variant: "outline", size: "sm" })}>Resend shipping email</button>
                    </form>
                  </div>
                )}
              </Card></div>
            ) : null}

            <Card title="Other status changes" subtitle="Paymob marks an order as paid by itself. Shipping is done from the Shipping box (courier and tracking).">
              {nextStatuses.length > 0 ? (
                <div className="space-y-3">
                  {nextStatuses.map((nextStatus) => (
                    <form key={nextStatus} action={updateOrderStatusAction}>
                      <input type="hidden" name="id" value={order.id} />
                      <input type="hidden" name="status" value={nextStatus} />
                      {nextStatus === OrderStatus.CANCELLED ? (
                        <ConfirmSubmitButton
                          variant="outline"
                          className="w-full"
                          confirmMessage={`Cancel order ${order.orderNumber}? You can reinstate it later. Cancelling does not refund the customer.`}
                        >
                          Move to {plainValue(nextStatus)}
                        </ConfirmSubmitButton>
                      ) : (
                        <button type="submit" className={buttonClass({ variant: "outline", className: "w-full" })}>
                          {order.status === OrderStatus.CANCELLED ? `Reinstate order (${plainValue(nextStatus).toLowerCase()})` : `Move to ${plainValue(nextStatus)}`}
                        </button>
                      )}
                    </form>
                  ))}
                </div>
              ) : (
                <EmptyState title="No further status changes available" />
              )}
            </Card>
          </aside>
        </div>
      </div>
    </main>
  );
}
