"use client";

// Fix List 8.10: tell the customer when one picture covers another on the same side of the shirt.
import { useEffect, useState } from "react";
import type { GarmentColor, ProductType } from "@prisma/client";
import { getPlacementSide } from "src/studio/render/placement-config";
import { resolvePlacement } from "src/studio/render/transform";
import type { ArtworkLayer } from "src/studio/artwork-layers";

type Layer = ArtworkLayer & { url: string };

export default function useOverlapWarning(layers: Layer[], product: ProductType, color: GarmentColor): string | null {
  const [aspects, setAspects] = useState<Record<string, number>>({});
  useEffect(() => {
    for (const { url } of layers) {
      if (aspects[url]) continue;
      const probe = new Image();
      probe.onload = () => {
        if (probe.naturalWidth > 0) setAspects((prev) => ({ ...prev, [url]: probe.naturalHeight / probe.naturalWidth }));
      };
      probe.src = url;
    }
  }, [aspects, layers]);

  // The printed rectangle of each picture (cut at its frame), on the model photo's own pixel grid.
  const printed = layers.flatMap((layer) => {
    const aspect = aspects[layer.url];
    if (!aspect) return [];
    try {
      const r = resolvePlacement({
        product, color, placement: layer.placement,
        transform: { x: layer.x, y: layer.y, scale: layer.scale, rotation: layer.rotation },
        templateWidth: 971, templateHeight: 1390, artworkWidth: 1000, artworkHeight: Math.round(1000 * aspect),
      });
      const c = r.clip!;
      const rect = {
        side: getPlacementSide(layer.placement),
        x1: Math.max(r.left, c.left), y1: Math.max(r.top, c.top),
        x2: Math.min(r.left + r.width, c.left + c.width), y2: Math.min(r.top + r.height, c.top + c.height),
      };
      return rect.x2 > rect.x1 && rect.y2 > rect.y1 ? [rect] : [];
    } catch {
      return [];
    }
  });
  const overlaps = printed.some((a, i) =>
    printed.slice(i + 1).some((b) => a.side === b.side && Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 2 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 2),
  );
  return overlaps ? "Some pictures overlap, so one will cover another. Move, resize or remove one." : null;
}
