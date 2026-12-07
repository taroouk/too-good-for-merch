// file: src/components/admin/OrderSides.tsx
//
// The orders list at a glance: which sides each order prints, with the
// customer's preview of each (frozen at checkout).
import { orderArtworkLayers, resolveOrderMockupIds } from "src/lib/orders/display";
import { sidesWithLayers } from "src/studio/artwork-layers";

export default function OrderSides({ items }: { items: Array<{ id: string; preview: unknown }> }) {
  const views = items.flatMap((item) => {
    const ids = resolveOrderMockupIds(item.preview, null);
    const layers = orderArtworkLayers(item.preview);
    return (["front", "back"] as const).flatMap((side) => {
      const id = side === "back" ? ids.backAiMockupId : ids.aiMockupId;
      // Fix List 7.3: every order shows a picture. Without a mockup, show that side's uploaded artwork.
      const layer = layers.find((l) => sidesWithLayers([l]).includes(side));
      const src = id ? `/api/mockups/${id}/file` : layer ? `/api/assets/${layer.assetId}/file` : null;
      return src ? [{ key: `${item.id}-${side}`, label: side === "back" ? "Back" : "Front", src }] : [];
    });
  });
  if (!views.length) return null;
  const shown = views.slice(0, 4);
  return (
    <span className="mt-2 flex flex-wrap items-end gap-2">
      {shown.map((view) => (
        <span key={view.key} className="block text-center">
          <span className="flex h-14 w-11 items-center justify-center overflow-hidden rounded-md bg-admin-canvas text-2xs text-admin-faint">
            {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
            <img src={view.src} alt={`${view.label} preview`} loading="lazy" className="h-full w-full object-contain" />
          </span>
          <span className="mt-0.5 block text-2xs font-semibold uppercase tracking-wide text-admin-faint">{view.label}</span>
        </span>
      ))}
      {views.length > shown.length ? <span className="pb-4 text-xs text-admin-faint">+{views.length - shown.length}</span> : null}
    </span>
  );
}
