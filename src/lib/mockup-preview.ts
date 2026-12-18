// file: src/lib/mockup-preview.ts
//
// Which picture represents a customer's design on the Bag, Wishlist, Orders
// and Checkout cards. A build's mockup pointers can lag behind the design
// (the customer switched to a black Oversized shirt after the mockup of a
// white Fitted one was made), and showing that stale photo is wrong. A mockup
// is only used when its fingerprint matches the design as it is NOW (same
// artwork, placement, zoom, product and colour); otherwise the card shows the
// plain garment in the right cut and colour.
import { optimizedPhoto } from "./optimized-image";
import { draftArtworkLayers, layersForSide, sideFingerprint, sidesWithLayers, type ArtworkLayer } from "../studio/artwork-layers";
import { BASELINE_RENDER_DPI } from "../studio/render/transform";

type MockupPointers = {
  aiMockupId?: string | null;
  aiMockupFingerprint?: string | null;
};

export type PreviewDraft = MockupPointers & {
  product: string | null;
  color: string | null;
  artworkLayers?: unknown;
  primaryAssetId?: string | null;
  artworkPlacement?: unknown;
};

// What the mockup generators actually render: anything that is not literally
// OVERSIZED/BLACK renders as FITTED/WHITE.
export function mockupProduct(product: string | null): "FITTED" | "OVERSIZED" {
  return product === "OVERSIZED" ? "OVERSIZED" : "FITTED";
}
export function mockupColor(color: string | null): "BLACK" | "WHITE" {
  return color === "BLACK" ? "BLACK" : "WHITE";
}

// The plain garment photo for a cut and colour.
export function plainGarmentImage(product: string | null, color: string | null, side: "front" | "back" = "front"): string {
  const colour = mockupColor(color) === "BLACK" ? "Black" : "White";
  const view = side === "back" ? " Back" : "";
  return optimizedPhoto(mockupProduct(product) === "OVERSIZED" ? `/images/Oversized ${colour}${view}.png` : `/images/TGFM ${colour}${view}.png`);
}

// The id of a mockup that is current for this design, or null.
export function freshMockupId(draft: PreviewDraft, layers?: ArtworkLayer[]): string | null {
  const expected = sideFingerprint({
    layers: layersForSide(layers ?? draftArtworkLayers(draft), "front"),
    product: mockupProduct(draft.product),
    color: mockupColor(draft.color),
    dpi: BASELINE_RENDER_DPI,
  });
  if (!expected) return null;
  if (draft.aiMockupId && draft.aiMockupFingerprint === expected) return draft.aiMockupId;
  return null;
}

// URL for the card picture: the design's own mockup when it is current,
// otherwise the plain garment in the right cut and colour.
export function designPreviewUrl(draft: PreviewDraft, layers?: ArtworkLayer[]): string {
  const id = freshMockupId(draft, layers);
  return id ? `/api/mockups/${id}/file` : plainGarmentImage(draft.product, draft.color);
}

// Order items freeze their layers and mockup ids at checkout. The picture is
// the frozen mockup when its fingerprint still matches the item's own design
// (right cut, right colour, the customer's artwork); a mismatch falls back to
// the plain garment of the ordered cut and colour. Orders from before layers
// were frozen cannot be checked and keep their recorded mockup.
export function orderItemPreviewUrl(
  item: { product: string | null; color: string | null; preview: unknown },
  mockupIds: { aiMockupId: string | null },
  fingerprintById: Map<string, string | null>,
  layers: ArtworkLayer[],
): string {
  const candidates = [mockupIds.aiMockupId].filter((id): id is string => Boolean(id));
  if (!layers.length) {
    return candidates.length ? `/api/mockups/${candidates[0]}/file` : plainGarmentImage(item.product, item.color);
  }
  const expected = sideFingerprint({
    layers: layersForSide(layers, "front"),
    product: mockupProduct(item.product),
    color: mockupColor(item.color),
    dpi: BASELINE_RENDER_DPI,
  });
  const match = expected ? candidates.find((id) => fingerprintById.get(id) === expected) : null;
  return match ? `/api/mockups/${match}/file` : plainGarmentImage(item.product, item.color);
}

// The mockup pointers that are current for the design, front and back. Used
// when an order freezes its snapshot, so an order never records a mockup of a
// different colour, cut or artwork than the one being bought.
export function freshMockupPointers(
  draft: PreviewDraft & {
    backAiMockupId?: string | null;
    backAiMockupFingerprint?: string | null;
  },
  layers: ArtworkLayer[],
) {
  const expected = (side: "front" | "back") =>
    sideFingerprint({
      layers: layersForSide(layers, side),
      product: mockupProduct(draft.product),
      color: mockupColor(draft.color),
      dpi: BASELINE_RENDER_DPI,
    });
  const front = expected("front");
  const back = expected("back");
  const keep = (id: string | null | undefined, fingerprint: string | null | undefined, want: string | null) =>
    id && want && fingerprint === want ? id : null;
  return {
    aiMockupId: keep(draft.aiMockupId, draft.aiMockupFingerprint, front),
    backAiMockupId: keep(draft.backAiMockupId, draft.backAiMockupFingerprint, back),
  };
}

// One picture per garment side that carries artwork -- what every card and
// the admin show, so a front + back design is never represented by its front
// alone (and a back-only one never by a blank front).
export type SidePreview = { side: "front" | "back"; label: "Front" | "Back"; url: string };

function sidesOf(layers: ArtworkLayer[]): Array<"front" | "back"> {
  const sides = sidesWithLayers(layers);
  return sides.length ? sides : ["front"];
}

const sidePreview = (side: "front" | "back", url: string): SidePreview => ({ side, label: side === "back" ? "Back" : "Front", url });

// A live design (Bag, Wishlist, Checkout): each side's mockup when it is
// current for the design, otherwise that side of the plain garment.
export function designSidePreviews(
  draft: PreviewDraft & { backAiMockupId?: string | null; backAiMockupFingerprint?: string | null },
  layers: ArtworkLayer[] = draftArtworkLayers(draft),
): SidePreview[] {
  const fresh = freshMockupPointers(draft, layers);
  return sidesOf(layers).map((side) => {
    const id = side === "back" ? fresh.backAiMockupId : fresh.aiMockupId;
    return sidePreview(side, id ? `/api/mockups/${id}/file` : plainGarmentImage(draft.product, draft.color, side));
  });
}

// An ordered item (frozen at checkout), with the same matching rule as
// orderItemPreviewUrl. Orders from before layers were frozen show whatever
// mockups they recorded.
export function orderItemSidePreviews(
  item: { product: string | null; color: string | null },
  mockupIds: { aiMockupId: string | null; backAiMockupId: string | null },
  fingerprintById: Map<string, string | null>,
  layers: ArtworkLayer[],
): SidePreview[] {
  const idFor = (side: "front" | "back") => (side === "back" ? mockupIds.backAiMockupId : mockupIds.aiMockupId);
  if (!layers.length) {
    const recorded = (["front", "back"] as const).flatMap((side) => {
      const id = idFor(side);
      return id ? [sidePreview(side, `/api/mockups/${id}/file`)] : [];
    });
    return recorded.length ? recorded : [sidePreview("front", plainGarmentImage(item.product, item.color))];
  }
  return sidesOf(layers).map((side) => {
    const expected = sideFingerprint({
      layers: layersForSide(layers, side),
      product: mockupProduct(item.product),
      color: mockupColor(item.color),
      dpi: BASELINE_RENDER_DPI,
    });
    const id = idFor(side);
    const matches = Boolean(id && expected && fingerprintById.get(id) === expected);
    return sidePreview(side, matches ? `/api/mockups/${id}/file` : plainGarmentImage(item.product, item.color, side));
  });
}
