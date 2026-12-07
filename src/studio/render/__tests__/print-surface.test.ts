// file: src/studio/render/__tests__/print-surface.test.ts
//
// Back prints follow the angle of the photographed back: one perspective, shared
// by the server render and the CSS preview.
import assert from "node:assert/strict";
import sharp from "sharp";
import type { GarmentColor, ProductType } from "@prisma/client";
import { getPlacementBox, getPlacementFrameAspect } from "../placement-config";
import { applyHomography, cssSurfaceStyle, getAngledBackSurface, getFrontLeanDegrees, getPrintSurface, homography, surfaceInFrame, type Quad } from "../print-surface";
import { compositeArtworkOntoBase } from "../composite";
import { scaleResolvedPlacement } from "../transform";
import { runSuite } from "./test-harness";

const SQUARE: Quad = [[0, 0], [1, 0], [1, 1], [0, 1]];
const PRODUCTS: ProductType[] = ["FITTED", "OVERSIZED"];
const COLORS: GarmentColor[] = ["WHITE", "BLACK"];

export async function runAll() {
  return runSuite("print-surface", {
    "back prints never leave their frame; straight front photos are not mapped"() {
      for (const product of PRODUCTS) {
        for (const color of COLORS) {
          if (color === "WHITE") assert.equal(getPrintSurface(product, color, "FULL_FRONT"), null);
          // Fix List 3.1: back prints are rendered straight on (no perspective).
          // ...except the Oversized White back, which turns into the body at the model's angle (owner request, 7 Dec 2026).
          const turned = product === "OVERSIZED" && color === "WHITE";
          assert.equal(getPrintSurface(product, color, "FULL_BACK") !== null, turned);
          assert.equal(getPrintSurface(product, color, "CENTER_BACK") !== null, turned);
          const surface = getAngledBackSurface(product, color, "FULL_BACK")!;
          for (const [u, v] of surface) assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1, `${product}/${color}: ${u},${v}`);
        }
      }
    },

    "a leaning front photo turns every front print rigidly with the body"() {
      const aspects = { FITTED: 971 / 1390, OVERSIZED: 971 / 1390 };
      for (const product of ["FITTED", "OVERSIZED"] as const) {
        const degrees = getFrontLeanDegrees(product, "BLACK");
        assert.ok(degrees < 0 && degrees > -12);
        const centres: number[] = [];
        for (const placement of ["FULL_FRONT", "CENTER_FRONT", "LEFT_CHEST", "RIGHT_CHEST"] as const) {
          const box = getPlacementBox(product, "BLACK", placement);
          const w = box.widthPct;
          const h = w * getPlacementFrameAspect(placement);
          const q = getPrintSurface(product, "BLACK", placement)!.map(([u, v]) => [u * w, v * h]);
          // top edge: same length as the frame, turned by exactly the lean
          assert.ok(Math.abs(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) - w) < 1e-9, `${placement}: stretched`);
          assert.ok(Math.abs((Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]) * 180) / Math.PI - degrees) < 1e-6, `${placement}: angle`);
          if (placement.endsWith("CHEST")) centres.push(box.yPct / aspects[product] + (q[0][1] + q[2][1]) / 2);
        }
        assert.ok(centres[1] < centres[0], "the right chest sits higher than the left, with the shoulder line");
      }
    },

    "the perspective takes each frame corner exactly onto its surface corner"() {
      const frame = { left: 40, top: 60, width: 300, height: 347 };
      const from = surfaceInFrame(SQUARE, frame);
      const to = surfaceInFrame(getAngledBackSurface("FITTED", "BLACK", "FULL_BACK")!, frame);
      const m = homography(from, to);
      from.forEach(([x, y], i) => {
        const [X, Y] = applyHomography(m, x, y);
        assert.ok(Math.abs(X - to[i][0]) < 1e-6 && Math.abs(Y - to[i][1]) < 1e-6, `corner ${i}`);
      });
    },

    "the preview perspective keeps the whole print in front of the camera, wherever the frame sits"() {
      for (const product of PRODUCTS) {
        for (const color of COLORS) {
          const frame = { left: 900, top: 700, width: 120, height: 139 };
          const { transform } = cssSurfaceStyle(getAngledBackSurface(product, color, "FULL_BACK")!, frame);
          const v = transform.slice("matrix3d(".length, -1).split(",").map(Number);
          // w for a point relative to the frame's corner; the print may be zoomed past the frame before clipping.
          for (const x of [-120, 0, 120, 240]) for (const y of [-139, 0, 139, 278]) assert.ok(v[3] * x + v[7] * y + v[15] > 0.3, `${product}/${color} at ${x},${y}`);
        }
      }
    },

    async "the rendered print covers the slanted surface and nothing outside it"() {
      const base = await sharp({ create: { width: 400, height: 400, channels: 4, background: "#ffffff" } }).png().toBuffer();
      const art = await sharp({ create: { width: 100, height: 100, channels: 4, background: "#0000ff" } }).png().toBuffer();
      const surface: Quad = [[0, 0], [1, 0.2], [0.9, 0.9], [0, 1]];
      const clip = { left: 100, top: 100, width: 200, height: 200 };
      const out = await compositeArtworkOntoBase(base, art, { ...clip, rotation: 0, clip, surface }, null);
      const { data, info } = await sharp(out).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const printed = (x: number, y: number) => data[(y * info.width + x) * 4] < 100;
      assert.ok(printed(105, 105), "top-left corner");
      assert.ok(printed(200, 200), "centre");
      assert.ok(printed(105, 295), "bottom-left corner");
      assert.ok(!printed(290, 110), "above the sloping top edge");
      assert.ok(printed(290, 145), "just under the sloping top edge");
      assert.ok(!printed(296, 270), "right of the leaning side");
      assert.ok(!printed(95, 200) && !printed(305, 200), "outside the frame");
    },

    "scaling a resolved placement keeps its surface"() {
      const surface = getAngledBackSurface("OVERSIZED", "WHITE", "FULL_BACK")!;
      const clip = { left: 1, top: 2, width: 3, height: 4 };
      assert.equal(scaleResolvedPlacement({ ...clip, rotation: 0, clip, surface }, 1.7).surface, surface);
    },
  });
}
