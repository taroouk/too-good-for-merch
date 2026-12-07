// file: src/studio/render/fabric-shading.ts
//
// Makes a composited print look PRINTED ON the garment rather than pasted
// over a photo of one.
//
// The compositor's job (composite.ts) is pure geometry: resize the artwork
// into the resolved box, rotate it, alpha-over it onto the base. That is
// correct and deterministic, and it is also exactly what a sticker looks
// like -- a perfectly flat, perfectly lit rectangle sitting on top of a
// photograph that has folds, wrinkles, seams, a light source and a shadow
// side. The eye reads the mismatch instantly, even when it cannot name it.
//
// What this module adds, in the order the eye notices it:
//
//   1. SHADING TRANSFER (by far the biggest effect). The garment's own
//      light and shade, sampled from the pixels the print is about to
//      cover, is re-applied to the print. Where the fabric goes into a
//      fold the ink goes with it; where it catches the light the ink
//      brightens. This is the single thing that makes a flat overlay stop
//      looking flat, and it comes from the real photo -- nothing is
//      simulated, invented or randomised.
//
//   2. HIGHLIGHT LIFT. Shading transfer is multiplicative, which is right
//      for shadow but cannot do anything for DARK ink: black artwork at
//      luminance 20 is still black at 1.18x. Real cloth does not behave
//      that way -- where a fold catches the light, the specular sheen sits
//      ON TOP of whatever is printed there, so a black print visibly picks
//      up the fold. That is an additive, roughly neutral term, and it is
//      kept small (a dozen levels at most) because it is a sheen, not a
//      light source.
//
//   3. INK ABSORPTION. Real DTG ink soaks into cotton instead of sitting
//      on it as a sealed film, so a print is very slightly translucent and
//      its edges are very slightly soft (the weave breaks up a hard vector
//      edge at the fibre level). A razor-sharp 100%-opaque edge is a
//      digital-only artifact.
//
// DETERMINISM: no RNG, no synthesized noise, no generated grain -- every
// value below is derived from the base image's own pixels, so identical
// input still produces byte-identical output. That is a hard requirement:
// a mockup is fingerprint-cached, so a
// renderer that produced even slightly different bytes for the same
// request would defeat the cache and, worse, mean the customer could
// approve one image and be shipped another.
//
// A note on the shading MODEL, which went through two wrong versions
// before this one.
//
// The obvious formulation is a RATIO: multiply the artwork by
// (pixelLuminance / regionMeanLuminance). It breaks on dark garments. On a
// black tee with a mean luminance near 30, an ordinary fold at 15 becomes
// a 0.5x multiplier and a highlight at 70 becomes 2.3x, so the print picks
// up violent contrast the garment itself does not have -- and, worse,
// drifts toward the fabric's own colour, which quietly repaints the
// customer's artwork.
//
// The next formulation is an ABSOLUTE difference from the mean times a
// fixed gain. That is stable, but it is timid in exactly the case that
// matters: these are evenly-lit studio product shots, so the real fold
// contrast on the chest is only a handful of luminance levels, and a fixed
// gain leaves the print visibly flatter than the cloth around it.
//
// What is used below normalizes each placement region by ITS OWN standard
// deviation before applying the gain. The garment photo decides how much
// contrast a fold represents; this decides how much of the print's
// modulation that fold is worth. The effect therefore reads consistently
// on a bright white tee, a black one, a crisp fold and a soft one, without
// any per-garment tuning table -- and a genuinely flat region (a standard
// deviation at or below the floor) still produces almost no modulation,
// so sensor noise never gets amplified into fake texture.
import sharp, { type OutputInfo } from "sharp";
import { RendererError } from "./errors";

export type FabricShadingOptions = {
  // 0 disables shading transfer entirely; 1 applies the full modulation
  // derived from the garment. Values above 1 over-drive it (and look it).
  strength: number;
  // Peak modulation, reached at `contrastClamp` standard deviations from
  // the region mean: the deepest sampled fold darkens the print to
  // (1 - amplitude)x and the brightest highlight lifts it to
  // (1 + amplitude)x.
  amplitude: number;
  // How many standard deviations from the mean count as the full range.
  // Beyond this the modulation saturates rather than growing, so a hard
  // shadow edge clipping the placement box cannot dominate the print.
  contrastClamp: number;
  // Floor on the region's standard deviation, in luminance levels. This is
  // what stops a nearly flat region from having its own sensor noise
  // normalized up into visible fake grain: below this, the division stops
  // adapting and the modulation simply stays small.
  minStdDev: number;
  // Hard floor/ceiling on the multiplier. A blown highlight or a deep
  // shadow at the very edge of the placement box must never be able to
  // crush the print to black or blow it to white.
  minMultiplier: number;
  maxMultiplier: number;
  // Specular sheen added on top of the multiplied result, as a fraction of
  // full scale, reached at the same `contrastClamp` limit. Applied only to
  // pixels BRIGHTER than the region mean -- a shadow is an absence of
  // light, already handled by the multiplier, so there is nothing to
  // subtract here.
  highlightLift: number;
  // Ink absorption: the print's overall opacity, and the radius over which
  // its own edges are softened. Both are deliberately small -- they are
  // meant to be felt, not seen.
  inkOpacity: number;
  edgeSoftenSigma: number;
  // Weave transfer: the garment's own fine-grain luminance (photo minus its
  // blur) laid over the ink, in luminance levels per level of weave, so the
  // cloth's texture reads THROUGH the print the way it does in real DTG.
  // 0 disables it.
  textureGain: number;
  // "zscore" (the original model): modulation is the garment's deviation in
  // units of its own standard deviation, so even a shallow fold on a bright
  // garment can drive the full `amplitude`. "relative": modulation is the
  // garment's deviation relative to its mean brightness (never below
  // `relativeFloor`), so the print's fold depth follows the cloth's own fold
  // depth -- a 10% shadow on white cloth darkens the print by ~10%, not 26%.
  model?: "zscore" | "relative";
  relativeFloor?: number;
  // Scale on the relative deviation (1 = exactly the cloth's own fold depth).
  relativeGain?: number;
  // Fold displacement (Fix List 3.2/3.3): the print is pushed/pulled by the
  // cloth's own low-frequency light and shade, the same displacement-map
  // technique a retoucher uses, so straight lines in the artwork bend with
  // the folds instead of staying ruler-straight like a sticker. Value is the
  // largest shift as a fraction of the print's shorter side (0 disables).
  foldDisplacement?: number;
  // Softest edge, as a fraction of the print's shorter side: the outline blur
  // grows with the print so a big print doesn't keep a razor edge.
  edgeSoftenRelative?: number;
  // Ink soaks INTO light cloth (DTG): the print is multiplied by the cloth's own light and shade (so white ink looks like
  // the shirt, and every fold darkens every colour), and its colours sit slightly muted. `weight` is how much of the
  // cloth multiply replaces the plain fold shading; `gain` exaggerates the cloth's own fold depth; `mute` is the fraction
  // of colour taken out. Only light garments (white ink needs no underbase there) - dark cloth keeps the old model.
  inkOnCloth?: { weight: number; gain: number; mute: number };
  // DARK cloth (mean luminance < 130): a crisp black photo has folds of only a few levels, which the normal "relative"
  // model (divided by a floor of 100) turns into nothing. Here the fold depth is measured against the cloth's OWN
  // brightness (floored at `floor`), so the same few levels become a real fold in the ink, and the ink is muted a little.
  darkInk?: { gain: number; floor: number; amplitude: number; mute: number };
};

// Tuned by rendering the real garment photos in public/images at several
// settings and comparing them side by side, not picked for roundness.
//
// The ceiling is set by where it starts to look wrong rather than by where
// it stops being visible. Past roughly amplitude 0.3 two things break on a
// WHITE garment: the red bar in the test artwork goes blotchy (the weave
// is being normalized up into mottling rather than shading), and solid
// black ink picks up a milky veil from the highlight lift. Both are worse
// than a slightly flat print, because a flat print reads as a clean
// product shot while those read as a bad composite. The values below sit
// just under that.
//
// minStdDev 5 is just above the measured noise floor of these photos'
// flattest chest areas, so flat fabric stays flat.
export const DEFAULT_FABRIC_SHADING: FabricShadingOptions = {
  strength: 1,
  // "relative" model (see FabricShadingOptions.model): the print's fold depth
  // follows the cloth's own. The original z-score model, kept below as
  // ZSCORE_FABRIC_SHADING, drove 2.5-4.8x the cloth's fold depth and ~3x its
  // fine grain on white garments (measured in assets-work/shading-review),
  // which read as blotches and ripples in white and flat-colour areas.
  model: "relative",
  relativeFloor: 100,
  relativeGain: 1.8,
  amplitude: 0.2,
  contrastClamp: 2.5,
  minStdDev: 5,
  minMultiplier: 0.6,
  maxMultiplier: 1.4,
  highlightLift: 0.03,
  inkOpacity: 0.96,
  edgeSoftenSigma: 0.45,
  textureGain: 1.1,
  foldDisplacement: 0.007,
  edgeSoftenRelative: 0.0025,
  inkOnCloth: { weight: 0.9, gain: 3.6, mute: 0.08 },
  darkInk: { gain: 1.7, floor: 30, amplitude: 0.16, mute: 0.05 },
};

// Angled back prints (print-surface.ts): the back panel turns away from the
// light and creases at the waist, so the print follows the cloth a bit harder
// than a flat-on chest print does.
export const BACK_SURFACE_FABRIC_SHADING: FabricShadingOptions = {
  ...DEFAULT_FABRIC_SHADING,
  relativeGain: 1.6,
  amplitude: 0.18,
  highlightLift: 0.015,
  inkOpacity: 0.95,
  edgeSoftenSigma: 0.6,
  // The back photos' knit has a visible rib; at the full chest value it shows
  // through solid ink as thin stripes.
  textureGain: 0.2,
  inkOnCloth: { weight: 0.8, gain: 2.0, mute: 0.07 },
  darkInk: { gain: 1.4, floor: 30, amplitude: 0.14, mute: 0.05 },
};

// The previous model and values, for comparison and tests.
export const ZSCORE_FABRIC_SHADING: FabricShadingOptions = {
  strength: 1,
  amplitude: 0.26,
  contrastClamp: 2.5,
  minStdDev: 5,
  minMultiplier: 0.6,
  maxMultiplier: 1.4,
  highlightLift: 0.06,
  inkOpacity: 0.96,
  edgeSoftenSigma: 0.45,
  textureGain: 0.6,
};

// Shading transfer needs the garment pixels the print will cover. If the
// placement lands even partly off the base image there is no garment there
// to sample, and inventing one would be worse than not shading at all --
// callers fall back to a flat composite. (In practice the UI clamps drags
// to the garment's safe area, so this is a server-side-only edge case.)
export function canSampleShadingRegion(
  region: { left: number; top: number; width: number; height: number },
  baseWidth: number,
  baseHeight: number,
): boolean {
  return (
    region.width > 0 &&
    region.height > 0 &&
    region.left >= 0 &&
    region.top >= 0 &&
    region.left + region.width <= baseWidth &&
    region.top + region.height <= baseHeight
  );
}

// Exported for its own unit tests: the whole per-pixel model in one pure
// function, so the shading curve can be checked against hand-computed
// values without going near sharp or a real image.
export function shadingMultiplier(
  luminance: number,
  meanLuminance: number,
  stdDev: number,
  options: FabricShadingOptions,
): number {
  // How far this pixel sits from the region's mean, measured in the
  // region's OWN units of variation -- then saturated, so the modulation
  // is bounded no matter how extreme the sample.
  if (options.model === "relative") {
    const rel = ((luminance - meanLuminance) / Math.max(meanLuminance, options.relativeFloor ?? 100)) * (options.relativeGain ?? 1);
    const sat = Math.min(options.amplitude, Math.max(-options.amplitude, rel));
    return 1 + Math.min(options.maxMultiplier - 1, Math.max(options.minMultiplier - 1, sat)) * options.strength;
  }
  const spread = Math.max(stdDev, options.minStdDev);
  const normalized = (luminance - meanLuminance) / spread;
  const saturated = Math.min(options.contrastClamp, Math.max(-options.contrastClamp, normalized));
  const raw = 1 + (saturated / options.contrastClamp) * options.amplitude;
  const clamped = Math.min(options.maxMultiplier, Math.max(options.minMultiplier, raw));
  // Interpolate from "no modulation" (1) toward the clamped multiplier, so
  // strength scales the EFFECT rather than the luminance -- at strength 0
  // this is exactly 1 for every input, which is what makes the whole pass
  // provably a no-op when disabled.
  return 1 + (clamped - 1) * options.strength;
}

// The additive companion to shadingMultiplier: how many levels (0-255) of
// specular sheen a pixel at this luminance picks up. Zero at or below the
// region mean -- see FabricShadingOptions.highlightLift.
export function highlightLiftLevels(
  luminance: number,
  meanLuminance: number,
  stdDev: number,
  options: FabricShadingOptions,
): number {
  const spread = Math.max(stdDev, options.minStdDev);
  const normalized = (luminance - meanLuminance) / spread;
  if (normalized <= 0) return 0;
  const saturated = Math.min(options.contrastClamp, normalized);
  return (saturated / options.contrastClamp) * options.highlightLift * 255 * options.strength;
}

// `artwork` is the already-resized, already-rotated RGBA print; `garment`
// is the exact same-sized crop of the base image the print will cover.
// Returns a new RGBA PNG of identical dimensions, ready to be composited
// at the same offset the crop came from.
export async function applyFabricShading(
  artwork: Buffer,
  garment: Buffer,
  options: FabricShadingOptions = DEFAULT_FABRIC_SHADING,
): Promise<Buffer> {
  let art: { data: Buffer; info: OutputInfo };
  let lum: { data: Buffer; info: OutputInfo };
  try {
    art = await sharp(artwork).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    lum = await sharp(garment)
      // The garment crop can carry an alpha channel (the template PNGs are
      // cut out against transparency); flatten it away against mid-grey so
      // a stray transparent pixel reads as "no shading information here"
      // rather than as pure black, which would otherwise drag the region
      // mean down and darken the entire print.
      .flatten({ background: { r: 128, g: 128, b: 128 } })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new RendererError("Could not read the garment surface under the artwork.", 500);
  }

  if (art.info.width !== lum.info.width || art.info.height !== lum.info.height) {
    throw new RendererError(
      "The garment sample and the artwork must be the same size to transfer shading.",
      500,
    );
  }

  const pixels = art.info.width * art.info.height;
  if (pixels === 0) return artwork;

  // Folds are a LOW-frequency signal; the weave is high-frequency. Split the
  // garment luminance so folds shade the print smoothly (no blotching from
  // fabric grain) and the grain is applied separately as texture.
  const width = art.info.width;
  const height = art.info.height;
  const lumRaw = Buffer.alloc(pixels);
  for (let i = 0; i < pixels; i++) lumRaw[i] = lum.data[i * lum.info.channels];
  // The fold-scale blur is kept in FLOAT. As 8-bit it moves in whole
  // luminance steps, and a steep shading curve turns each step into a visible
  // 4-5 level jump across the print -- contour rings and blotches in flat
  // areas (measured: print grain ~3x the cloth's own). Float steps are
  // continuous, so flat colours stay flat.
  let smooth: Float32Array;
  let mid: Buffer;
  try {
    const foldSigma = Math.max(1.5, Math.min(width, height) / 28);
    const blurred = await sharp(lumRaw, { raw: { width, height, channels: 1 } })
      .blur(foldSigma)
      // blur() hands back 3 channels for a 1-channel input; without this the
      // buffer below is read interleaved: only the top third of the cloth,
      // stretched over the whole print, with fine horizontal stripes.
      .extractChannel(0)
      .raw({ depth: "float" })
      .toBuffer();
    smooth = new Float32Array(blurred.buffer.slice(blurred.byteOffset, blurred.byteOffset + pixels * 4));
    mid = await sharp(lumRaw, { raw: { width, height, channels: 1 } }).blur(1.2).extractChannel(0).raw().toBuffer();
  } catch {
    throw new RendererError("Could not read the garment surface under the artwork.", 500);
  }

  let artChannels = art.info.channels;

  let total = 0;
  for (let i = 0; i < pixels; i++) total += smooth[i];
  const mean = total / pixels;

  // Fold displacement: resample the print through the cloth's fold map
  // (bilinear, deterministic). Done before shading so ink and shade line up.
  const maxShift = (options.foldDisplacement ?? 0) * Math.min(width, height);
  if (maxShift >= 0.5 && Number.isFinite(mean) && mean >= 1) {
    // Normalised by the cloth's own fold contrast (not its brightness), so a
    // gently creased white chest still bends the print; minStdDev keeps a
    // truly flat area from amplifying noise into wobble.
    let v2 = 0;
    for (let i = 0; i < pixels; i++) v2 += (smooth[i] - mean) * (smooth[i] - mean);
    const denom = Math.max(Math.sqrt(v2 / pixels), options.minStdDev) * options.contrastClamp;
    const src = art.data;
    const ch = artChannels;
    const out = Buffer.alloc(pixels * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        let v = (smooth[i] - mean) / denom;
        v = v < -1 ? -1 : v > 1 ? 1 : v;
        const sx = Math.min(width - 1, Math.max(0, x + v * maxShift));
        const sy = Math.min(height - 1, Math.max(0, y + v * maxShift));
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const x1 = Math.min(width - 1, x0 + 1);
        const y1 = Math.min(height - 1, y0 + 1);
        const fx = sx - x0;
        const fy = sy - y0;
        const a = (y0 * width + x0) * ch;
        const b = (y0 * width + x1) * ch;
        const c = (y1 * width + x0) * ch;
        const d = (y1 * width + x1) * ch;
        for (let k = 0; k < 4; k++) {
          const ka = ch === 4 ? k : k === 3 ? -1 : k;
          const pa = ka < 0 ? 255 : src[a + ka];
          const pb = ka < 0 ? 255 : src[b + ka];
          const pc = ka < 0 ? 255 : src[c + ka];
          const pd = ka < 0 ? 255 : src[d + ka];
          const top = pa + (pb - pa) * fx;
          const bottom = pc + (pd - pc) * fx;
          out[i * 4 + k] = Math.round(top + (bottom - top) * fy);
        }
      }
    }
    art = { data: out, info: { ...art.info, channels: 4 } };
    artChannels = 4;
  }

  // A region with no usable luminance signal at all (a pure-black crop)
  // has no shading to transfer, and normalizing into it would only
  // amplify sensor noise. Leave the print exactly as it was.
  if (!Number.isFinite(mean) || mean < 1) return artwork;

  let variance = 0;
  for (let i = 0; i < pixels; i++) {
    const delta = smooth[i] - mean;
    variance += delta * delta;
  }
  const stdDev = Math.sqrt(variance / pixels);

  // Light garments only: the brightest cloth under the print is "unprinted white" for the cloth multiply.
  const ink = options.inkOnCloth && mean >= 130 ? options.inkOnCloth : null;
  const dark = options.darkInk && mean < 130 ? options.darkInk : null;
  let clothWhite = 0;
  if (ink) for (let i = 0; i < pixels; i++) if (smooth[i] > clothWhite) clothWhite = smooth[i];
  clothWhite = Math.max(clothWhite, 180);

  const shaded = Buffer.alloc(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const luminance = smooth[i];
    let multiplier = shadingMultiplier(luminance, mean, stdDev, options);
    if (dark) {
      const rel = ((luminance - mean) / Math.max(mean, dark.floor)) * dark.gain;
      multiplier = 1 + Math.min(dark.amplitude, Math.max(-dark.amplitude, rel)) * options.strength;
    }
    if (ink) {
      // cloth multiply: 1 at the cloth's brightest, falling with every fold; the cloth's own fold depth is exaggerated
      // by `gain` (a crisp studio photo has gentle folds) but never below 0.7 so ink is never crushed.
      const cloth = Math.max(0.7, Math.min(1, 1 - (1 - luminance / clothWhite) * ink.gain));
      multiplier = multiplier * (1 - ink.weight) + cloth * ink.weight;
    }
    const sheen = highlightLiftLevels(luminance, mean, stdDev, options);
    const weave = (lumRaw[i] - mid[i]) * options.textureGain;
    const src = i * artChannels;
    const dst = i * 4;
    for (let c = 0; c < 3; c++) {
      let base = art.data[src + c];
      const mute = ink ? ink.mute : dark ? dark.mute : 0;
      if (mute > 0) {
        const grey = 0.299 * art.data[src] + 0.587 * art.data[src + 1] + 0.114 * art.data[src + 2];
        base = base + (grey - base) * mute;
      }
      // Scaled by the ink's own value: pure black stays black, light ink shows
      // the cloth's grain most.
      const value = Math.round(base * multiplier + sheen + weave * (base / 255));
      shaded[dst + c] = value < 0 ? 0 : value > 255 ? 255 : value;
    }
    // Alpha carries the print's shape, never its shading -- modulating it
    // here would make the artwork semi-transparent in folds and let the
    // garment's own colour bleed through the ink, which is a different
    // (and wrong) effect entirely.
    const alpha = Math.round(art.data[src + 3] * options.inkOpacity);
    shaded[dst + 3] = alpha < 0 ? 0 : alpha > 255 ? 255 : alpha;
  }

  try {
    let pipeline = sharp(shaded, {
      raw: { width: art.info.width, height: art.info.height, channels: 4 },
    });

    const edgeSigma = Math.max(options.edgeSoftenSigma, (options.edgeSoftenRelative ?? 0) * Math.min(width, height));
    if (edgeSigma > 0) {
      // Soften the print's OUTLINE only: blur the alpha channel on its
      // own and re-join it, leaving the artwork's colours untouched. A
      // blur of the whole RGBA would smear the design itself, which is
      // not what ink does -- the fibres break up the edge, not the
      // picture.
      const softAlpha = await sharp(shaded, {
        raw: { width: art.info.width, height: art.info.height, channels: 4 },
      })
        .extractChannel(3)
        // sharp's blur needs sigma >= 0.3.
        .blur(Math.max(0.3, edgeSigma))
        .raw()
        .toBuffer();

      const joined = Buffer.alloc(pixels * 4);
      for (let i = 0; i < pixels; i++) {
        joined[i * 4] = shaded[i * 4];
        joined[i * 4 + 1] = shaded[i * 4 + 1];
        joined[i * 4 + 2] = shaded[i * 4 + 2];
        joined[i * 4 + 3] = softAlpha[i];
      }
      pipeline = sharp(joined, {
        raw: { width: art.info.width, height: art.info.height, channels: 4 },
      });
    }

    return await pipeline.png({ compressionLevel: 9 }).toBuffer();
  } catch {
    throw new RendererError("Failed to apply fabric shading to the artwork.", 500);
  }
}
