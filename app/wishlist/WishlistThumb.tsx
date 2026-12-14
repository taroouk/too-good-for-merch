// Fix List 8.15: the small picture of a saved design. With a current mockup that is shown; otherwise the plain garment with
// the customer's artwork laid on it, so the card never shows an empty shirt.
import type { GarmentColor, ProductType } from "@prisma/client";
import { layersForSide, type ArtworkLayer } from "src/studio/artwork-layers";
import type { SidePreview } from "src/lib/mockup-preview";
import { getPlacementBox, getPlacementFrameAspect } from "src/studio/render/placement-config";

export default function WishlistThumb({ view, layers, product, color, alt }: { view: SidePreview; layers: ArtworkLayer[]; product: ProductType; color: GarmentColor; alt: string }) {
  const overlays = view.url.startsWith("/api/mockups/") ? [] : layersForSide(layers, view.side);
  return (
    // Same shape as the model photos (971 x 1390), so placement percentages land where they do in the Studio.
    <div className="relative h-28 shrink-0" style={{ aspectRatio: "971 / 1390", containerType: "inline-size" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
      <img src={view.url} alt={alt} className="h-full w-full object-contain" />
      {overlays.map((layer) => {
        const box = getPlacementBox(product, color, layer.placement);
        return (
          <div
            key={layer.placement}
            className="absolute overflow-hidden"
            style={{ left: `${box.xPct * 100}%`, top: `${box.yPct * 100}%`, width: `${box.widthPct * 100}%`, aspectRatio: `1 / ${getPlacementFrameAspect(layer.placement, product, color)}` }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
            <img
              src={`/api/assets/${layer.assetId}/file`}
              alt=""
              className="absolute left-0 top-0 w-full"
              style={{ transform: `translate(${layer.x * 100}cqw, ${layer.y * 100}cqw) scale(${layer.scale}) rotate(${layer.rotation}deg)` }}
            />
          </div>
        );
      })}
    </div>
  );
}
