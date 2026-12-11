// file: src/studio/render/print-surface.ts
//
// The back photos are taken at an angle, so a back print drawn as an upright
// rectangle reads as a sticker. Each back photo therefore has a PRINT SURFACE:
// where the four corners of the flat print frame really land on that shirt
// (shoulder slope, the far side receding, the side seam leaning in). The
// artwork is laid out flat in the frame as before (drag, scale, clip are
// unchanged) and the finished layer is mapped through this perspective -- by
// composite.ts on the server and by a CSS matrix3d in the live preview, from
// the same numbers. On the backs, corners only ever move INWARD, so a print never
// leaves its frame; leaning front photos turn the whole frame with the body. Pure module: safe to import from client components.
import type { GarmentColor, PlacementType, ProductType } from "@prisma/client";
import { getPlacementBox, getPlacementFrameAspect, getPlacementSide } from "./placement-config";

export type Point = [number, number];
// Top-left, top-right, bottom-right, bottom-left.
export type Quad = [Point, Point, Point, Point];

// Corners as fractions of the frame's width (x) and height (y). Re-read these
// whenever a back photo is replaced.
// The Fitted backs are turned the most, so the print is also foreshortened
// (narrower than its frame) and its far edge is clearly shorter.
const FITTED_WHITE: Quad = [[0.025, 0], [0.945, 0.09], [0.915, 0.935], [0.065, 1]];
const FITTED_BLACK: Quad = [[0.02, 0], [0.945, 0.095], [0.855, 0.925], [0.08, 1]];
// Kept close to the frame so the print lands where the customer placed it in the popup (a stronger turn pulled
// the far edge up to ~18% inside the chosen frame).
const OVERSIZED_WHITE: Quad = [[0.03, 0.02], [0.96, 0], [0.91, 1], [0, 0.98]];
const OVERSIZED_BLACK: Quad = [[0.005, 0], [1, 0.03], [0.983, 0.99], [0.012, 1]];

// Front photos where the model leans: the shoulders and collar rise to the
// viewer's right, so every front print is turned with the body (degrees, as in
// CSS: negative is anticlockwise) about the middle of the chest -- a left chest
// logo drops and a right chest logo rises with the shoulder line. `aspect` is
// the photo's width / height. Re-read whenever one of these photos is replaced.
const FRONT_LEAN: Partial<Record<ProductType, Partial<Record<GarmentColor, { degrees: number; aspect: number }>>>> = {
  FITTED: { BLACK: { degrees: -5.5, aspect: 971 / 1390 } },
  OVERSIZED: { BLACK: { degrees: -6.5, aspect: 971 / 1390 } },
};

export function getFrontLeanDegrees(product: ProductType, color: GarmentColor): number {
  return FRONT_LEAN[product]?.[color]?.degrees ?? 0;
}

function leaningSurface(product: ProductType, color: GarmentColor, placement: PlacementType): Quad | null {
  const lean = FRONT_LEAN[product]?.[color];
  if (!lean || !["FULL_FRONT", "CENTER_FRONT", "LEFT_CHEST", "RIGHT_CHEST"].includes(placement)) return null;
  // Everything in canvas-WIDTH units, so a rotation is a true rotation.
  const rect = (name: PlacementType) => {
    const box = getPlacementBox(product, color, name);
    return { x: box.xPct, y: box.yPct / lean.aspect, w: box.widthPct, h: box.widthPct * getPlacementFrameAspect(name) };
  };
  const chest = rect("FULL_FRONT");
  const pivot: Point = [chest.x + chest.w / 2, chest.y + chest.h / 2];
  const own = rect(placement);
  const radians = (lean.degrees * Math.PI) / 180;
  const corners: Quad = [[0, 0], [1, 0], [1, 1], [0, 1]];
  return corners.map(([u, v]) => {
    const dx = own.x + u * own.w - pivot[0];
    const dy = own.y + v * own.h - pivot[1];
    const x = pivot[0] + dx * Math.cos(radians) - dy * Math.sin(radians);
    const y = pivot[1] + dx * Math.sin(radians) + dy * Math.cos(radians);
    return [(x - own.x) / own.w, (y - own.y) / own.h];
  }) as Quad;
}

// Fix List 3.1: back prints are shown straight on -- the art sits flat in its
// frame on the back instead of being turned away with the angled photo. The
// per-photo back surfaces are kept (getAngledBackSurface) in case a back photo
// ever needs them again, but no longer used for rendering.
export function getPrintSurface(product: ProductType, color: GarmentColor, placement: PlacementType): Quad | null {
  if (getPlacementSide(placement) === "front") return leaningSurface(product, color, placement);
  // The Oversized White back follows the turn of the photo a little (8 Dec 2026): same frame as the popup, but the
  // print is drawn on the turned back, not flat over it.
  if (product === "OVERSIZED" && color === "WHITE" && placement === "FULL_BACK") return OVERSIZED_WHITE;
  return null;
}

export function getAngledBackSurface(product: ProductType, color: GarmentColor, placement: PlacementType): Quad | null {
  if (placement !== "FULL_BACK" && placement !== "CENTER_BACK") return null;
  if (product === "OVERSIZED") return color === "BLACK" ? OVERSIZED_BLACK : OVERSIZED_WHITE;
  return color === "BLACK" ? FITTED_BLACK : FITTED_WHITE;
}

// The surface in pixels for a frame of the given position and size.
export function surfaceInFrame(
  surface: Quad,
  frame: { left: number; top: number; width: number; height: number },
): Quad {
  return surface.map(([u, v]) => [frame.left + u * frame.width, frame.top + v * frame.height]) as Quad;
}

// 3x3 perspective matrix (row major, last element 1) taking each `from` corner
// to the matching `to` corner.
export function homography(from: Quad, to: Quad): number[] {
  const rows: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i];
    const [X, Y] = to[i];
    rows.push([x, y, 1, 0, 0, 0, -X * x, -X * y, X]);
    rows.push([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y]);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = rows[r][col] / rows[col][col];
      for (let c = col; c < 9; c++) rows[r][c] -= f * rows[col][c];
    }
  }
  return [...rows.map((row, i) => row[8] / row[i]), 1];
}

export function applyHomography(m: number[], x: number, y: number): Point {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

// The same matrix as a CSS transform (column major), for an element whose
// transform-origin is its top-left corner.
export function cssMatrix3d(m: number[]): string {
  const [a, b, c, d, e, f, g, h, i] = m;
  return `matrix3d(${[a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, i].join(",")})`;
}

// The preview's CSS for a stage-sized wrapper. The perspective is expressed
// from the FRAME's own top-left corner (via transform-origin): measured from the
// stage's corner, its horizon can fall between the two and the browser then
// treats the whole print as behind the camera and draws nothing.
export function cssSurfaceStyle(
  surface: Quad,
  frame: { left: number; top: number; width: number; height: number },
): { transformOrigin: string; transform: string } {
  const local = { left: 0, top: 0, width: frame.width, height: frame.height };
  const m = homography(surfaceInFrame([[0, 0], [1, 0], [1, 1], [0, 1]], local), surfaceInFrame(surface, local));
  return { transformOrigin: `${frame.left}px ${frame.top}px`, transform: cssMatrix3d(m) };
}
