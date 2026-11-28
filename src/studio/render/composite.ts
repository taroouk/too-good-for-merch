// file: src/studio/render/composite.ts
import sharp from "sharp";
import { RendererError } from "./errors";
import { trimToVisibleBounds } from "./garment-bbox";
import { applyHomography, homography, surfaceInFrame, type Quad } from "./print-surface";
import {
  BACK_SURFACE_FABRIC_SHADING,
  DEFAULT_FABRIC_SHADING,
  applyFabricShading,
  canSampleShadingRegion,
  type FabricShadingOptions,
} from "./fabric-shading";
import type { ResolvedPlacement } from "./types";

type Rect = { left: number; top: number; width: number; height: number };

// Cuts the flat print layer to its frame and maps it through the frame ->
// surface perspective. Returns the smallest layer holding the result (null when
// nothing of the print is inside the frame). Each output pixel averages 3x3
// premultiplied bilinear samples, so slanted edges stay smooth.
async function warpToSurface(
  layer: Buffer,
  at: { left: number; top: number },
  frame: Rect,
  surface: Quad,
): Promise<(Rect & { data: Buffer }) | null> {
  const { data, info } = await sharp(layer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const x1 = Math.max(at.left, frame.left);
  const y1 = Math.max(at.top, frame.top);
  const x2 = Math.min(at.left + info.width, frame.left + frame.width);
  const y2 = Math.min(at.top + info.height, frame.top + frame.height);
  if (x2 <= x1 || y2 <= y1) return null;

  const flat = surfaceInFrame([[0, 0], [1, 0], [1, 1], [0, 1]], frame);
  const target = surfaceInFrame(surface, frame);
  const forward = homography(flat, target);
  const inverse = homography(target, flat);
  const corners = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(([x, y]) => applyHomography(forward, x, y));
  const left = Math.floor(Math.min(...corners.map((p) => p[0])));
  const top = Math.floor(Math.min(...corners.map((p) => p[1])));
  const width = Math.max(1, Math.ceil(Math.max(...corners.map((p) => p[0]))) - left);
  const height = Math.max(1, Math.ceil(Math.max(...corners.map((p) => p[1]))) - top);

  const out = Buffer.alloc(width * height * 4);
  const SAMPLES = 3;
  const sum = [0, 0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      sum.fill(0);
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const [fx, fy] = applyHomography(inverse, left + x + (sx + 0.5) / SAMPLES, top + y + (sy + 0.5) / SAMPLES);
          if (fx < x1 || fx >= x2 || fy < y1 || fy >= y2) continue;
          const u = fx - at.left - 0.5;
          const v = fy - at.top - 0.5;
          const u0 = Math.floor(u);
          const v0 = Math.floor(v);
          for (let dy = 0; dy < 2; dy++) {
            for (let dx = 0; dx < 2; dx++) {
              const px = Math.min(info.width - 1, Math.max(0, u0 + dx));
              const py = Math.min(info.height - 1, Math.max(0, v0 + dy));
              const weight = (dx ? u - u0 : 1 - (u - u0)) * (dy ? v - v0 : 1 - (v - v0));
              const i = (py * info.width + px) * 4;
              const alpha = (data[i + 3] / 255) * weight;
              sum[0] += data[i] * alpha;
              sum[1] += data[i + 1] * alpha;
              sum[2] += data[i + 2] * alpha;
              sum[3] += alpha;
            }
          }
        }
      }
      if (sum[3] <= 0) continue;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(sum[c] / sum[3]);
      out[o + 3] = Math.round((sum[3] / (SAMPLES * SAMPLES)) * 255);
    }
  }
  const png = await sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { data: png, left, top, width, height };
}

// Used by the AI Mockup post-compositor (artwork onto Gemini's
// photorealistic garment) and by the internal template renderer in engines/
// (artwork onto the clean template, no route uses it) -- the actual pixel-level compositing mechanics
// (resize artwork to the resolved box, rotate around its own center if
// requested, recompute the post-rotation offset, composite onto the base
// image) must be identical in both places; only the base image and the
// resolved geometry passed in differ. Extracted from sharp-renderer.ts
// so there is exactly one place that performs this compositing, not two
// copies that could drift apart.
export async function compositeArtworkOntoBase(
  baseImage: Buffer,
  artwork: Buffer,
  resolved: ResolvedPlacement,
  // Fabric realism (see fabric-shading.ts): the garment's own light, shade
  // and folds re-applied to the print, plus ink absorption. Pass
  // `{ ...DEFAULT_FABRIC_SHADING, strength: 0 }` -- or null -- for the
  // bare geometric composite. Defaulted ON deliberately: both callers put artwork onto a
  // photograph of real fabric, and both looked like stickers without it.
  shading: FabricShadingOptions | null = DEFAULT_FABRIC_SHADING,
  // False when `artwork` is an already prepared layer that must not be trimmed.
  trim = true,
): Promise<Buffer> {
  // Trim to the artwork's own visible content FIRST, before anything below
  // reads its dimensions -- so resolved.width/height (the user's configured
  // scale) get applied to the visible artwork, not a transparent-padded
  // canvas around it. Errors here (e.g. a fully-transparent upload) are
  // already an actionable RendererError -- let them propagate as-is rather
  // than being swallowed into the generic message in the catch block below.
  const trimmedArtwork = trim ? await trimToVisibleBounds(artwork) : artwork;

  let resizedArtwork: Buffer;
  try {
    let pipeline = sharp(trimmedArtwork)
      .resize({
        width: resolved.width,
        height: resolved.height,
        fit: "fill",
        withoutEnlargement: false,
      })
      .ensureAlpha();

    if (resolved.rotation) {
      pipeline = pipeline.rotate(resolved.rotation, {
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      });
    }

    resizedArtwork = await pipeline.png().toBuffer();
  } catch {
    throw new RendererError("Artwork could not be resized for compositing.", 500);
  }

  // Rotation can grow the resized buffer's bounding box beyond
  // resolved.width/height; re-read actual dimensions so the composite
  // offset centers correctly on the originally resolved anchor point.
  const resizedMeta = await sharp(resizedArtwork).metadata();
  const actualWidth = resizedMeta.width ?? resolved.width;
  const actualHeight = resizedMeta.height ?? resolved.height;
  const left = Math.round(resolved.left - (actualWidth - resolved.width) / 2);
  const top = Math.round(resolved.top - (actualHeight - resolved.height) / 2);

  // Transfer the garment's own shading onto the print before compositing.
  // Sampled from the exact pixels the print is about to cover, at the
  // exact offset it will land on, so folds line up with the fabric they
  // come from. Skipped when the placement is not fully on the base image
  // (nothing to sample -- see canSampleShadingRegion) or when shading is
  // switched off, in which case this is the original flat composite.
  // An angled back photo: clip the flat print to its frame and map it onto the
  // shirt's print surface BEFORE shading, so the folds line up where the ink
  // actually lands.
  if (resolved.surface && resolved.clip) {
    const warped = await warpToSurface(resizedArtwork, { left, top }, resolved.clip, resolved.surface);
    if (!warped) return sharp(baseImage).png({ compressionLevel: 9 }).toBuffer();
    return compositeArtworkOntoBase(
      baseImage,
      warped.data,
      { left: warped.left, top: warped.top, width: warped.width, height: warped.height, rotation: 0 },
      shading === DEFAULT_FABRIC_SHADING ? BACK_SURFACE_FABRIC_SHADING : shading,
      false,
    );
  }

  let printLayer = resizedArtwork;
  if (shading && shading.strength > 0) {
    const baseMeta = await sharp(baseImage).metadata();
    const region = { left, top, width: actualWidth, height: actualHeight };
    if (canSampleShadingRegion(region, baseMeta.width ?? 0, baseMeta.height ?? 0)) {
      let garmentUnderPrint: Buffer;
      try {
        garmentUnderPrint = await sharp(baseImage).extract(region).png().toBuffer();
      } catch {
        throw new RendererError("Failed to sample the garment under the artwork.", 500);
      }
      printLayer = await applyFabricShading(resizedArtwork, garmentUnderPrint, shading);
    }
  }

  // Cut the print off at the placement frame (the same rectangle the Studio
  // clips its preview to), so a zoomed or tall artwork can never print past
  // it. Done after rotation and shading, on the final printed pixels.
  let placeLeft = left;
  let placeTop = top;
  if (resolved.clip) {
    const x1 = Math.max(left, resolved.clip.left);
    const y1 = Math.max(top, resolved.clip.top);
    const x2 = Math.min(left + actualWidth, resolved.clip.left + resolved.clip.width);
    const y2 = Math.min(top + actualHeight, resolved.clip.top + resolved.clip.height);
    if (x2 <= x1 || y2 <= y1) {
      // Entirely outside its frame: nothing to print.
      return sharp(baseImage).png({ compressionLevel: 9 }).toBuffer();
    }
    if (x1 !== left || y1 !== top || x2 !== left + actualWidth || y2 !== top + actualHeight) {
      try {
        printLayer = await sharp(printLayer)
          .extract({ left: x1 - left, top: y1 - top, width: x2 - x1, height: y2 - y1 })
          .png()
          .toBuffer();
      } catch {
        throw new RendererError("Failed to fit the artwork to its print frame.", 500);
      }
      placeLeft = x1;
      placeTop = y1;
    }
  }

  try {
    // sharp's .png() strips metadata (no ICC profile, no timestamps) by
    // default unless .withMetadata() is explicitly called, which keeps
    // output deterministic for identical pixel input.
    return await sharp(baseImage)
      .composite([
        // "atop": the print sits ON the garment photo and the base keeps its
        // own transparency -- ink never lands on the cut-out around the model
        // and never makes the soft garment edge more opaque.
        { input: printLayer, left: placeLeft, top: placeTop, blend: "atop" },
      ])
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch {
    throw new RendererError("Failed to composite artwork onto garment image.", 500);
  }
}

// The garment crop is sent to Gemini on white, and Gemini may redraw the
// shirt, an arm or the hair a few pixels slimmer than the photo. The template
// alpha keeps the photo's silhouette, so that white background then shows as
// white slivers along dark edges. Starting from the transparent background,
// this walks inwards through pixels that are bright in the generated image but
// clearly darker in the photo, and puts the photo's own pixels back. Interior
// highlights are never reached, and white-on-white edges are left alone.
export async function removeWhiteSpill(image: Buffer, template: Buffer): Promise<Buffer> {
  const meta = await sharp(template).metadata();
  if (!meta.hasAlpha) return image;
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const gen = await sharp(image).resize(width, height, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const ref = await sharp(template).ensureAlpha().raw().toBuffer();
  const total = width * height;
  const luma = (d: Buffer, o: number) => 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
  const isSpill = (i: number) =>
    Math.min(gen[i * 3], gen[i * 3 + 1], gen[i * 3 + 2]) > 110 && luma(gen, i * 3) - luma(ref, i * 4) > 45;

  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);
  let tail = 0;
  for (let i = 0; i < total; i++) {
    if (ref[i * 4 + 3] < 128) {
      seen[i] = 1;
      queue[tail++] = i;
    }
  }
  const out = Buffer.from(gen);
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const x = i % width;
    for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (n < 0 || n >= total || seen[n] || !isSpill(n)) continue;
      seen[n] = 1;
      queue[tail++] = n;
      ref.copy(out, n * 3, n * 4, n * 4 + 3);
    }
  }
  return sharp(out, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

// The model/garment template photos have transparent backgrounds (~30% of
// pixels) and soft semi-transparent edges (hair, shoulders). Gemini returns
// an opaque JPEG, so splicing its crop back over the template turned every
// transparent pixel inside the crop black and hard-edged the silhouette
// (most visible on the Oversized photos, whose subject crop takes in more
// background). Re-applying the template's OWN alpha channel after the
// splice puts the original transparency and soft edges back exactly; the
// garment itself is fully opaque in the template, so prints are unaffected.
export async function restoreTemplateAlpha(image: Buffer, template: Buffer): Promise<Buffer> {
  const templateMeta = await sharp(template).metadata();
  if (!templateMeta.hasAlpha) return image;
  const width = templateMeta.width ?? 0;
  const height = templateMeta.height ?? 0;
  // Assembled by hand from raw buffers: sharp's joinChannel() did not carry
  // the alpha values through unchanged (verified: ~35% of pixels differed),
  // while copying the bytes guarantees the template's exact alpha.
  const rgb = await sharp(image).resize(width, height, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const alpha = await sharp(template).ensureAlpha().extractChannel(3).raw().toBuffer();
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = rgb[i * 3];
    rgba[i * 4 + 1] = rgb[i * 3 + 1];
    rgba[i * 4 + 2] = rgb[i * 3 + 2];
    rgba[i * 4 + 3] = alpha[i];
  }
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

// Gemini answers with a SQUARE image whatever it is sent (observed: a tall
// 603x1185 crop came back 1024x1024). Stretching that square onto the tall
// crop is what elongated the model's face and body in AI mockups of tall
// garment photos. So the crop is sent centred on a white SQUARE canvas and,
// once Gemini has answered, the same rectangle is cut back out of its
// square answer -- no stretching anywhere, whatever the crop's shape.
export type SquareFrame = { side: number; padX: number; padY: number; width: number; height: number };

export function squareFrameFor(width: number, height: number): SquareFrame {
  const side = Math.max(width, height);
  return { side, padX: Math.floor((side - width) / 2), padY: Math.floor((side - height) / 2), width, height };
}

// `crop` (already flattened onto white) centred on a white side x side canvas.
export async function padCropToSquare(crop: Buffer, frame: SquareFrame): Promise<Buffer> {
  return sharp({ create: { width: frame.side, height: frame.side, channels: 3, background: "#ffffff" } })
    .composite([{ input: crop, left: frame.padX, top: frame.padY }])
    .png()
    .toBuffer();
}

// Cuts the original crop rectangle back out of Gemini's (square) answer.
// The answer is first scaled to side x side -- an identity-shaped resize,
// since both are square -- so the offsets line up whatever its pixel size.
export async function cropOutOfSquare(generated: Buffer, frame: SquareFrame): Promise<Buffer> {
  return sharp(generated)
    .resize({ width: frame.side, height: frame.side, fit: "fill" })
    .extract({ left: frame.padX, top: frame.padY, width: frame.width, height: frame.height })
    .toBuffer();
}
