// file: src/studio/render/gemini-print.ts
//
// "Gemini prints it" (NEXT_PUBLIC_MOCKUP_BASE="gemini-print"). The exact print is first composited by Sharp
// (composite.ts) at the geometry the Studio resolved; Gemini then only has to make that print LOOK printed: ink sitting
// in the weave, following the folds, lit by the same light. Gemini never decides WHERE or HOW BIG the print is, and it
// only ever sees (and can only change) a crop around the print: everything else on the photo stays byte-identical.
// Because a generative model can still drift, its answer is compared with what it was given and thrown away when the
// design moved or was redrawn (printWasPreserved), in which case the exact Sharp composite is used as it is.
//
// Pure module (sharp only, no network, no prisma): the Gemini call itself stays in the route.
import sharp from "sharp";

export type Rect = { left: number; top: number; width: number; height: number };

// The crop sent to Gemini: the union of the print frames plus a margin (so the print has fabric all around it to blend
// into), clamped to the image.
export function printRegion(frames: Rect[], imageWidth: number, imageHeight: number, margin = 0.1): Rect {
  if (!frames.length) throw new Error("printRegion needs at least one frame.");
  const left0 = Math.min(...frames.map((f) => f.left));
  const top0 = Math.min(...frames.map((f) => f.top));
  const right0 = Math.max(...frames.map((f) => f.left + f.width));
  const bottom0 = Math.max(...frames.map((f) => f.top + f.height));
  const padX = Math.round((right0 - left0) * margin);
  const padY = Math.round((bottom0 - top0) * margin);
  const left = Math.max(0, Math.round(left0) - padX);
  const top = Math.max(0, Math.round(top0) - padY);
  const right = Math.min(imageWidth, Math.round(right0) + padX);
  const bottom = Math.min(imageHeight, Math.round(bottom0) + padY);
  return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

export function printRefinePrompt(opts: { product: string | null; color: string | null; view: "front" | "back" }): string {
  const garment = `${(opts.color ?? "white").toLowerCase()} ${(opts.product ?? "t-shirt").toLowerCase()}`;
  return `
YOU ARE A PHOTO RETOUCHER, NOT A DESIGNER. The input is a photograph crop of a ${garment} (${opts.view} view) with a print (a logo / artwork) already placed on it.

TASK: make the print look like it was REALLY printed on the fabric (screen print / DTG), and change nothing else.
- Keep the print exactly as it is: the same artwork, the same letters and shapes, the same colours, the same position and the same size. Do NOT redraw, restyle, recolour, move, resize, rotate, crop, mirror or add anything to it.
- The print follows the fabric. It bends over folds, curves around the body and the sleeve seam, and gets lighter in the highlights and darker in the shadows, matching the light in the photo.
- It looks like ink in cotton: a very soft edge, a faint fabric texture showing through, slightly matte, no sticker or glossy look, no glow, no outline.
- A solid background that is part of the print stays printed too.
- The print is not covered by the model's arm, hair or hand. Anything in front of the shirt stays in front.
- Do not change the garment, the person, the pose, the background, the framing, the crop or the aspect ratio. Everything that is not the print must stay exactly as given.
- Do not add any other text, logo or graphic.
`.trim();
}

const SAMPLE = 96;

async function luma(image: Buffer, rect?: Rect): Promise<Uint8Array> {
  let pipeline = sharp(image).flatten({ background: "#ffffff" });
  if (rect) pipeline = pipeline.extract(rect);
  const { data } = await pipeline.resize(SAMPLE, SAMPLE, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return new Uint8Array(data);
}

// Mean absolute difference (0..1) between two images of the same scene after both are squashed to the same small grey
// thumbnail. Realism changes (soft shading, texture) move it a little; a moved, resized or redrawn design moves it a lot.
export async function thumbnailDifference(a: Buffer, b: Buffer): Promise<number> {
  const [la, lb] = await Promise.all([luma(a), luma(b)]);
  let sum = 0;
  for (let i = 0; i < la.length; i++) sum += Math.abs(la[i] - lb[i]);
  return sum / la.length / 255;
}

// Where the ink is: pixels clearly darker or lighter than the cloth around them, as a SAMPLE x SAMPLE mask.
async function inkMask(image: Buffer): Promise<Uint8Array> {
  const l = await luma(image);
  let mean = 0;
  for (const v of l) mean += v;
  mean /= l.length;
  return l.map((v) => (Math.abs(v - mean) > 60 ? 1 : 0)) as Uint8Array;
}

export const MAX_THUMBNAIL_DIFFERENCE = 0.08;
// Measured on a real answer for an unchanged design: ~0.58 (Gemini redraws the glyphs a little). A moved or resized
// design falls far below that.
export const MIN_INK_OVERLAP = 0.5;

// True when the refined crop still shows the same print in the same place as the one it was made from.
export async function printWasPreserved(original: Buffer, refined: Buffer): Promise<{ ok: boolean; difference: number; overlap: number }> {
  const difference = await thumbnailDifference(original, refined);
  const [a, b] = await Promise.all([inkMask(original), inkMask(refined)]);
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) both++;
    if (a[i] || b[i]) either++;
  }
  const overlap = either === 0 ? 1 : both / either;
  return { ok: difference <= MAX_THUMBNAIL_DIFFERENCE && overlap >= MIN_INK_OVERLAP, difference, overlap };
}

// Pastes `refined` (same size as `region`) over `base`, fading it out towards the crop's edges so no seam shows.
export async function spliceRefined(base: Buffer, refined: Buffer, region: Rect, feather = 0.06): Promise<Buffer> {
  const f = Math.max(2, Math.round(Math.min(region.width, region.height) * feather));
  const maskRect = await sharp({
    create: { width: Math.max(1, region.width - 2 * f), height: Math.max(1, region.height - 2 * f), channels: 3, background: "#ffffff" },
  })
    .extend({ top: f, bottom: f, left: f, right: f, background: "#000000" })
    .blur(Math.max(0.3, f / 2))
    .greyscale()
    .raw()
    .toBuffer();
  const rgb = await sharp(refined).resize(region.width, region.height, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const patch = await sharp(rgb, { raw: { width: region.width, height: region.height, channels: 3 } })
    .joinChannel(maskRect, { raw: { width: region.width, height: region.height, channels: 1 } })
    .png()
    .toBuffer();
  return sharp(base).composite([{ input: patch, left: region.left, top: region.top }]).png().toBuffer();
}

// `inner` (absolute coordinates) expressed inside `outer`'s own pixel grid.
export function relativeRect(outer: Rect, inner: Rect): Rect {
  return { left: inner.left - outer.left, top: inner.top - outer.top, width: inner.width, height: inner.height };
}
