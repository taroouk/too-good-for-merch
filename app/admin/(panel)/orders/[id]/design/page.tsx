// Fix List 7.7: "Open the design that belongs to this order". The Studio builder only opens for the design's owner
// (an admin was sent to their own projects instead), and the live design can change after checkout. This read-only
// page shows exactly what was ordered: the snapshot frozen on each order item.
import { requireStaff } from "src/lib/admin/auth";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "src/lib/prisma";
import Breadcrumbs from "src/components/admin/ui/Breadcrumbs";
import Card from "src/components/admin/ui/Card";
import { buttonClass } from "src/components/admin/ui/Button";
import { getFabricCatalog } from "src/lib/catalog";
import { orderArtworkLayers, orderItemExtras, resolveOrderMockupIds } from "src/lib/orders/display";
import { placementLabel } from "src/pricing/placements";
import { readableItemName, shortOrderNumber } from "src/lib/admin/order-state";
import { fileDownloadUrl, fileViewUrl, safeDownloadName } from "src/lib/admin/file-links";

export default async function AdminOrderDesignPage({ params }: { params: Promise<{ id: string }> }) {
  // The layout is not re-run on client-side navigation, so the page authorises the request itself.
  await requireStaff();
  const { id } = await params;
  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true, orderNumber: true, displayNumber: true, items: { select: { id: true, product: true, fabric: true, color: true, quantity: true, preview: true } } },
  });
  if (!order) notFound();
  const fabrics = await getFabricCatalog();
  const number = shortOrderNumber(order);
  const back = `/admin/orders/${order.id}/design`;

  return (
    <main className="px-4 py-10">
      <div className="mx-auto max-w-6xl space-y-6">
        <Breadcrumbs items={[{ label: "Orders", href: "/admin/orders" }, { label: number, href: `/admin/orders/${order.id}` }, { label: "Design" }]} />
        {order.items.map((item, index) => {
          const ids = resolveOrderMockupIds(item.preview, null);
          const layers = orderArtworkLayers(item.preview);
          const extras = orderItemExtras(item.preview);
          const mockups = [
            { label: "Front", id: ids.aiMockupId },
            { label: "Back", id: ids.backAiMockupId },
          ].filter((m): m is { label: string; id: string } => Boolean(m.id));
          return (
            <Card
              key={item.id}
              title={`${order.items.length > 1 ? `Item ${index + 1}: ` : ""}${readableItemName(item, fabrics)}`}
              subtitle={`Size ${extras.size ?? "not recorded"} · Quantity ${item.quantity}`}
            >
              {mockups.length ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {mockups.map((m) => {
                    const src = `/api/mockups/${m.id}/file`;
                    return (
                      <div key={m.id} className="rounded-2xl border border-admin-border bg-[#f7f6f3] p-3 text-center">
                        {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
                        <img src={src} alt={`${m.label} of the ordered design`} className="mx-auto max-h-[60vh] object-contain" />
                        <p className="mt-2 text-sm font-semibold text-admin-ink">{m.label}</p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-admin-faint">No preview picture was saved for this item.</p>
              )}
              {layers.length ? (
                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                  {layers.map((layer) => {
                    const src = `/api/assets/${layer.assetId}/file`;
                    const name = safeDownloadName(`${number}-${index + 1}-${placementLabel(layer.placement)}`);
                    return (
                      <div key={`${layer.placement}-${layer.assetId}`} className="flex items-center justify-between gap-3 rounded-xl border border-admin-border p-3 text-sm">
                        <span className="font-semibold text-admin-ink">{placementLabel(layer.placement)}</span>
                        <span className="flex gap-2">
                          <Link href={fileViewUrl(src, name, back)} className={buttonClass({ variant: "outline", size: "sm" })}>View</Link>
                          <a href={fileDownloadUrl(src)} download={name} className={buttonClass({ size: "sm" })}>Download</a>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
    </main>
  );
}
