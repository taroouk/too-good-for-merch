// file: src/studio/render/placement-config.ts
//
// Single source of truth for placement geometry, shared by the server
// compositor (sharp-renderer.ts) and, eventually, the client preview.
// No server-only imports (no `sharp`, no `node:fs`) so this module stays
// safe to import from client components.
import type { GarmentColor, PlacementType, ProductType } from "@prisma/client";
import type { GarmentSide, PlacementBox, TemplateRef } from "./types";
import { RendererError } from "./errors";

// A rectangle in an image's own canvas-relative fractions: x/width are
// fractions of the canvas WIDTH, y/height are fractions of the canvas
// HEIGHT. Same anchor convention as PlacementBox (top-left corner).
export type GarmentFrame = {
  xPct: number;
  yPct: number;
  widthPct: number;
  heightPct: number;
};

// Where the shirt's torso sits in each of the 8 model photos, read off a
// 5%-gridline overlay composited onto every one of them (`node scripts/
// measure-garment-frames.mjs grid`) -- the same "composite an overlay onto
// the real photo and look at it" method placement-config.ts's own boxes
// were calibrated with. Per (product, color, side) rather than per side
// alone because these 8 files
// are each an individually cropped photo: WHITE and BLACK of the same
// product genuinely differ by a few percent in both framing and hem
// height. Re-measure if any template photo is replaced.
export const TEMPLATE_FRAMES: Record<ProductType, Record<GarmentColor, Record<GarmentSide, GarmentFrame>>> = {
  FITTED: {
    WHITE: {
      front: { xPct: 0.2418, yPct: 0.3261, widthPct: 0.4627, heightPct: 0.5599 },
      back: { xPct: 0.3168, yPct: 0.275, widthPct: 0.3599, heightPct: 0.48 },
    },
    BLACK: {
      front: { xPct: 0.2787, yPct: 0.3521, widthPct: 0.4624, heightPct: 0.5275 },
      back: { xPct: 0.2753, yPct: 0.3, widthPct: 0.4494, heightPct: 0.595 },
    },
    CUSTOM: {
      front: { xPct: 0.2418, yPct: 0.3261, widthPct: 0.4627, heightPct: 0.5599 },
      back: { xPct: 0.3168, yPct: 0.275, widthPct: 0.3599, heightPct: 0.48 },
    },
  },
  OVERSIZED: {
    WHITE: {
      front: { xPct: 0.2256, yPct: 0.3689, widthPct: 0.498, heightPct: 0.5747 },
      back: { xPct: 0.2639, yPct: 0.3, widthPct: 0.4719, heightPct: 0.61 },
    },
    BLACK: {
      front: { xPct: 0.236, yPct: 0.2996, widthPct: 0.4958, heightPct: 0.6318 },
      back: { xPct: 0.2618, yPct: 0.25, widthPct: 0.5, heightPct: 0.5 },
    },
    CUSTOM: {
      front: { xPct: 0.2256, yPct: 0.3689, widthPct: 0.498, heightPct: 0.5747 },
      back: { xPct: 0.2639, yPct: 0.3, widthPct: 0.4719, heightPct: 0.61 },
    },
  },
  CUSTOM: {
    WHITE: {
      front: { xPct: 0.2418, yPct: 0.3261, widthPct: 0.4627, heightPct: 0.5599 },
      back: { xPct: 0.3168, yPct: 0.275, widthPct: 0.3599, heightPct: 0.48 },
    },
    BLACK: {
      front: { xPct: 0.2787, yPct: 0.3521, widthPct: 0.4624, heightPct: 0.5275 },
      back: { xPct: 0.2753, yPct: 0.3, widthPct: 0.4494, heightPct: 0.595 },
    },
    CUSTOM: {
      front: { xPct: 0.2418, yPct: 0.3261, widthPct: 0.4627, heightPct: 0.5599 },
      back: { xPct: 0.3168, yPct: 0.275, widthPct: 0.3599, heightPct: 0.48 },
    },
  },
};

// Where each print placement sits ON THE GARMENT, as fractions of the
// shirt's torso (the GarmentFrame above): x/width from the wearer's right
// side seam (viewer's left) across to the other seam, y from the shoulder
// line down to the hem. Based on standard print placements for a ~20"
// wide / ~28" long body (full front ~12" wide starting ~4" below the
// shoulder, centre chest ~8.5", chest logos ~4"), and matching the Figma
// placement cards (Left Chest is the wearer's left, i.e. the viewer's right, 8 Dec 2026). Defining them on the
// garment rather than on a photo means the SAME spec lands on the same
// spot of the flat tee in the popup (editor-surface.ts) and of every model
// photo here -- the earlier per-photo boxes covered ~94% of the torso for
// Full Front/Back, i.e. seam to seam, out over the model's arms.
const TORSO_PLACEMENTS: Partial<Record<PlacementType, PlacementBox>> = {
  // Read from the placement cards themselves (public/images/placements/*.svg, viewBox 100x112): the torso of the
  // drawn tee is x 24..76, y 7..81 (shoulder line to hem) and each card's picture is the frame, e.g. Full Front
  // x 31..69, y 26..38 tall => (31-24)/52 = .1346, (26-7)/74 = .2568, width 38/52 = .7308. Full Back uses the SAME
  // frame as Full Front (Fix List 2.2: it used to be a taller 38 x 44 frame starting higher).
  FULL_FRONT: { xPct: 0.1346, yPct: 0.2568, widthPct: 0.7308 },
  CENTER_FRONT: { xPct: 0.1346, yPct: 0.2568, widthPct: 0.7308 },
  LEFT_CHEST: { xPct: 0.6154, yPct: 0.2568, widthPct: 0.2692 },
  RIGHT_CHEST: { xPct: 0.1154, yPct: 0.2568, widthPct: 0.2692 },
  FULL_BACK: { xPct: 0.1346, yPct: 0.2568, widthPct: 0.7308 },
  CENTER_BACK: { xPct: 0.145, yPct: 0.18, widthPct: 0.71 },
};

// Height / width of each placement's frame (the placeholder in its thumbnail,
// public/images/Frame 1-6.png). Only Center Front is a wide crop
// (artwork-placeholder-2.png, 31x13); every other frame is square.
export function getPlacementFrameAspect(placement: PlacementType, product?: ProductType | null, color?: GarmentColor | null): number {
  if (isTallBackFrame(product, color, placement)) return TALL_BACK_FRAME.aspect;
  // Frame height / width as drawn on the placement cards: Center Front 38x17, the rest (Full Back included) square.
  if (placement === "CENTER_FRONT") return 17 / 38;
  return 1;
}
// Owner-drawn print area for the Oversized White back (7 Dec 2026): the frame the owner marked on the flat tee in the popup (7 Dec 2026, 80% of the body width,
// near-square there), carried to the photo by the same garment-relative mapping. Fractions of the 971 x 1390 photo; aspect = frame height / width in pixels.
const TALL_BACK_FRAME = { xPct: 0.3313, yPct: 0.39, widthPct: 0.3371, aspect: 1 };
function isTallBackFrame(product: ProductType | null | undefined, color: GarmentColor | null | undefined, placement: PlacementType): boolean {
  return product === "OVERSIZED" && (color === "WHITE" || color === "CUSTOM") && placement === "FULL_BACK";
}
export function getTemplateTorsoFrame(
  product: ProductType,
  color: GarmentColor,
  side: GarmentSide,
): GarmentFrame {
  return TEMPLATE_FRAMES[product][color][side];
}

// Re-measured directly against the CURRENT real template photos
// (public/images/TGFM White*.png, public/images/Oversized White*.png --
// these files were replaced mid-project with new, differently-framed
// photos; see getTemplateAspectRatio's own comment) by compositing each box
// as a translucent rectangle onto the real template and visually checking
// it lands on the model's actual shirt, iterating with a percent-gridline
// overlay for precision. The previous values here were calibrated against
// the OLD (now-replaced) template files and no longer lined up with the
// new photos at all -- CENTER_BACK/FULL_BACK in particular were landing on
// the model's hair, and LEFT_CHEST/RIGHT_CHEST overlapped each other and
// sat on the collar instead of chest-pocket height.
// NOTE: only the *_SLEEVE entries of FITTED_BOXES / OVERSIZED_BOXES are
// still read -- every front/back placement is now computed from
// TORSO_PLACEMENTS above (see getPlacementBox). The others are kept only
// to satisfy the Record<PlacementType, ...> shape.
const FITTED_BOXES: Record<PlacementType, PlacementBox> = {
  CENTER_FRONT: { xPct: 0.34, yPct: 0.4, widthPct: 0.32 },
  FULL_FRONT: { xPct: 0.2, yPct: 0.36, widthPct: 0.6 },
  LEFT_CHEST: { xPct: 0.56, yPct: 0.38, widthPct: 0.14 },
  RIGHT_CHEST: { xPct: 0.3, yPct: 0.38, widthPct: 0.14 },
  // BACK boxes below are calibrated separately from FRONT -- the back
  // template has different photo framing than the front template, so
  // identical (xPct, yPct) values do NOT land on the same physical body
  // location.
  CENTER_BACK: { xPct: 0.34, yPct: 0.38, widthPct: 0.32 },
  FULL_BACK: { xPct: 0.2, yPct: 0.34, widthPct: 0.6 },
  LEFT_SLEEVE: { xPct: 0.149, yPct: 0.434, widthPct: 0.082 },
  RIGHT_SLEEVE: { xPct: 0.766, yPct: 0.434, widthPct: 0.082 },
};

// See the FITTED_BOXES comment above -- same re-measurement, checked against
// the current Oversized White/Black.png and Oversized White/Black Back.png.
const OVERSIZED_BOXES: Record<PlacementType, PlacementBox> = {
  CENTER_FRONT: { xPct: 0.33, yPct: 0.4, widthPct: 0.34 },
  FULL_FRONT: { xPct: 0.18, yPct: 0.36, widthPct: 0.64 },
  LEFT_CHEST: { xPct: 0.55, yPct: 0.38, widthPct: 0.15 },
  RIGHT_CHEST: { xPct: 0.3, yPct: 0.38, widthPct: 0.15 },
  CENTER_BACK: { xPct: 0.33, yPct: 0.38, widthPct: 0.34 },
  FULL_BACK: { xPct: 0.18, yPct: 0.34, widthPct: 0.64 },
  LEFT_SLEEVE: { xPct: 0.126, yPct: 0.473, widthPct: 0.094 },
  RIGHT_SLEEVE: { xPct: 0.734, yPct: 0.473, widthPct: 0.094 },
};

const PLACEMENT_SIDES: Record<PlacementType, GarmentSide> = {
  LEFT_CHEST: "front",
  RIGHT_CHEST: "front",
  RIGHT_SLEEVE: "front",
  LEFT_SLEEVE: "front",
  CENTER_FRONT: "front",
  FULL_FRONT: "front",
  CENTER_BACK: "back",
  FULL_BACK: "back",
};

const TEMPLATE_FILES: Record<ProductType, Record<GarmentColor, Record<GarmentSide, string>>> = {
  FITTED: {
    BLACK: { front: "TGFM Black.png", back: "TGFM Black Back.png" },
    WHITE: { front: "TGFM White.png", back: "TGFM White Back.png" },
    CUSTOM: { front: "TGFM White.png", back: "TGFM White Back.png" },
  },
  OVERSIZED: {
    BLACK: { front: "Oversized Black.png", back: "Oversized Black Back.png" },
    WHITE: { front: "Oversized White.png", back: "Oversized White Back.png" },
    CUSTOM: { front: "Oversized White.png", back: "Oversized White Back.png" },
  },
  CUSTOM: {
    BLACK: { front: "TGFM Black.png", back: "TGFM Black Back.png" },
    WHITE: { front: "TGFM White.png", back: "TGFM White Back.png" },
    CUSTOM: { front: "TGFM White.png", back: "TGFM White Back.png" },
  },
};

function boxesForProduct(product: ProductType): Record<PlacementType, PlacementBox> {
  return product === "OVERSIZED" ? OVERSIZED_BOXES : FITTED_BOXES;
}

export function getPlacementSide(placement: PlacementType): GarmentSide {
  return PLACEMENT_SIDES[placement];
}

// The Oversized White back photo is turned, so a print centred on the frame the owner drew looks left of the body.
// The PHOTO frame is therefore moved right by this much; the popup (flat tee) keeps the owner's frame, so the dashed
// frame stays centred on the flat tee and the same drag lands a little further right on the photo (8 Dec 2026).
const TALL_BACK_PHOTO_SHIFT = 0; // the new Oversized White back photo (18 Dec 2026) is a straight back view, no shift needed
export function getPlacementBox(
  product: ProductType,
  color: GarmentColor,
  placement: PlacementType,
  opts?: { forEditor?: boolean },
): PlacementBox {
  if (isTallBackFrame(product, color, placement)) {
    const { xPct, yPct, widthPct } = TALL_BACK_FRAME;
    return { xPct: opts?.forEditor ? xPct : xPct + TALL_BACK_PHOTO_SHIFT, yPct, widthPct };
  }
  const torso = TORSO_PLACEMENTS[placement];
  if (torso) {
    const frame = getTemplateTorsoFrame(product, color, PLACEMENT_SIDES[placement]);
    return {
      xPct: frame.xPct + torso.xPct * frame.widthPct,
      yPct: frame.yPct + torso.yPct * frame.heightPct,
      widthPct: torso.widthPct * frame.widthPct,
    };
  }
  // Sleeves keep their photo-calibrated boxes (the torso frame deliberately
  // excludes the sleeves -- see GarmentFrame).
  const box = boxesForProduct(product)[placement];
  if (!box) {
    throw new RendererError(`No placement box configured for ${product}/${placement}.`, 400);
  }
  return box;
}

export function getGarmentTemplate(
  product: ProductType,
  color: GarmentColor,
  side: GarmentSide,
): TemplateRef {
  const file = TEMPLATE_FILES[product]?.[color]?.[side];
  if (!file) {
    throw new RendererError(`No garment template configured for ${product}/${color}/${side}.`, 400);
  }
  return { product, color, side, file };
}

// Real measured pixel dimensions of the CURRENT template files (verified via
// `sharp(...).metadata()` against every file in TEMPLATE_FILES, 2026-09-18):
// TGFM White.png 581x1185, TGFM Black.png 1118x2353, TGFM White Back.png
// 689x1345, TGFM Black Back.png 683x1439, Oversized White.png 619x1197,
// Oversized Black.png 646x1205, Oversized White Back.png 666x1213, Oversized
// Black Back.png 716x1310. Unlike the previous generation of these assets,
// NEITHER side is a clean square or a shared exact ratio across colors any
// more -- every one of the 8 files is its own individual tightly-cropped
// photo, front and back both landing in the ~0.47-0.55 (width/height) range.
// This constant is only ever a FALLBACK now: the client preview measures
// each image's real aspect ratio itself once it loads (see
// useImageAspectRatio.ts) rather than trusting a single hardcoded per-side
// value, precisely because these values go stale the moment the underlying
// photos are swapped for a different framing/crop -- exactly what happened
// here. resolvePlacement()'s own math is unaffected either way, since it
// always reads each template's actual width/height via sharp().metadata().
// Values below use the WHITE file of each side as the representative ratio
// (same convention as TEMPLATE_REFERENCE_WIDTH below).
// Re-measured 28 Nov 2026 (all 8 model photos replaced): TGFM White 820x1407 / Back 715x1911,
// TGFM Black 919x1649 / Back 617x1416, Oversized White 950x1655 / Back 841x1867,
// Oversized Black 803x1416 / Back 756x1416. The two Fitted backs are three-quarter views (the near arm
// covers about half of the back), so their back frames are the VISIBLE back panel only.
// Every BACK frame's height is chosen so (width px / height) is ~0.63, the drawn tee's own torso shape: the popup
// maps through that shape (getEditorMappingFrame), and a narrow/tall frame pushes the Full Back card off the tee.
const TEMPLATE_ASPECT_RATIO: Record<GarmentSide, number> = {
  front: 971 / 1390,
  back: 971 / 1390,
};

export function getTemplateAspectRatio(side: GarmentSide): number {
  return TEMPLATE_ASPECT_RATIO[side];
}

// P3-21k: TGFM Black.png (FITTED/BLACK/front) has never had the same native
// resolution as TGFM White.png -- sharp-renderer.ts sizes its final output
// off a canonical per-(product,side) reference width rather than each
// template's own raw metadata, so an otherwise-identical mockup request
// (same product/placement/transform/artwork/dpi) doesn't produce a
// different-sized output raster purely because one color's source photo
// happens to be a higher-resolution export than the other.
//
// This table holds the canonical REFERENCE WIDTH per (product, side) --
// deliberately just a width, not a fixed (width, height) pair -- so
// sharp-renderer.ts can derive a single uniform scale factor
// (referenceWidth / template's own actual width) and apply it to BOTH of
// the template's own actual dimensions. That preserves whatever aspect
// ratio the loaded template actually has (this file is not the place that
// decides aspect ratio -- see getTemplateAspectRatio above) while still
// normalizing absolute resolution across colors. Unlike the previous
// generation of assets, BLACK and WHITE now have genuinely different native
// aspect ratios (not just different resolutions of the same framing), so
// normalizing width no longer implies identical output height across
// colors any more -- see template-resolution-parity.test.ts's own updated
// assertions. Values below use each side's WHITE file width as the
// reference (arbitrary but consistent choice, matching the previous
// generation's convention of using the majority/lower-resolution file).
const TEMPLATE_REFERENCE_WIDTH: Record<ProductType, Record<GarmentSide, number>> = {
  FITTED: { front: 820, back: 715 },
  OVERSIZED: { front: 950, back: 841 },
  CUSTOM: { front: 820, back: 715 },
};

export function getTemplateReferenceWidth(product: ProductType, side: GarmentSide): number {
  return TEMPLATE_REFERENCE_WIDTH[product]?.[side] ?? TEMPLATE_REFERENCE_WIDTH.FITTED[side];
}

// The rectangle (top-left anchored, template-relative fractions) the
// artwork's own bounding box must stay inside while being dragged -- NOT
// the full canvas. These template photos are tightly, edge-to-edge cropped
// (no background border to detect a garment silhouette against, unlike a
// studio product-only shot), so the "canvas" already includes the model's
// head, hair, arms and legs well beyond the shirt itself. getDragBounds
// used to clamp only to the full [0,1] canvas, which let the user drag
// artwork up onto the face/hair or down onto the jeans -- outside the
// t-shirt entirely. These values are an eyeballed approximation of where
// the shirt actually sits in each of the 8 real template photos (roughly:
// collar/shoulder line down to the hem above the waistband, inset a bit
// from the outer arm/sleeve edges) -- re-check visually against the actual
// files if they're ever replaced again, the same way TEMPLATE_ASPECT_RATIO
// above needs to be.
const GARMENT_SAFE_AREA: Record<GarmentSide, PlacementBox & { heightPct: number }> = {
  front: { xPct: 0.08, yPct: 0.26, widthPct: 0.81, heightPct: 0.58 },
  back: { xPct: 0.06, yPct: 0.26, widthPct: 0.88, heightPct: 0.52 },
};

export function getGarmentSafeArea(side: GarmentSide): PlacementBox & { heightPct: number } {
  return GARMENT_SAFE_AREA[side];
}
