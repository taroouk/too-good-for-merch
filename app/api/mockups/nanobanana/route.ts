import { compressMockupImage, MOCKUP_MAX_SIDE } from "src/lib/image/compress-mockup";
import sharp, { type Metadata } from "sharp";
import { apiError, apiOk, readJsonObject } from "src/lib/api/responses";
import { prisma } from "src/lib/prisma";
import { rateLimitHeaders } from "src/lib/rate-limit";
import { rateLimit, rateLimitByKey } from "src/lib/rate-limit-db";
import { canAccessBuild } from "src/studio/permissions";
import { resolveMockupActor } from "src/lib/mockups/actor";
import { resolveGeminiEndpoint } from "src/lib/mockups/gemini-endpoint";
import { paidPreviewFor, usesGeminiPrint } from "src/lib/mockups/preview-base";
import {
  AI_MOCKUP_DAY_MS,
  AI_MOCKUP_GLOBAL_LIMIT_MESSAGE,
  AI_MOCKUP_USER_LIMIT_MESSAGE,
  aiMockupSignInGate,
  parseAiMockupCaps,
} from "src/lib/mockups/ai-policy";
import { getArtwork, validateMockupData } from "src/lib/storage";
import { upsertMockupForDraft } from "src/db/mockup";
import { PLACEMENTS, type PlacementKey } from "src/pricing/placements";
import { getGuestShopperId } from "src/lib/auth/guest-shopper";
import {
  normalizeArtworkLayers,
  sideFingerprint,
  sidesWithLayers,
  type ArtworkLayer,
} from "src/studio/artwork-layers";
import {
  BASELINE_RENDER_DPI,
  blankGarmentPrompt,
  compositeArtworkOntoBase,
  detectGarmentBBox,
  geminiErrorFromData,
  isRetryableGeminiFailure,
  loadTemplateBuffer,
  parseGeminiJson,
  removeWhiteSpill,
  restoreTemplateAlpha,
  squareFrameFor,
  padCropToSquare,
  cropOutOfSquare,
  resolvePlacement,
  RendererError,
  trimToVisibleBounds,
  MOCKUP_OUTPUT_SCALE,
  scaleResolvedPlacement,
  getTemplateReferenceWidth,
} from "src/studio/render";
import { printRefinePrompt, printRegion, printWasPreserved, relativeRect, spliceRefined } from "src/studio/render/gemini-print";

export const runtime = "nodejs";
// 60s is the highest value guaranteed to be valid on every Vercel plan tier
// (it's the Hobby plan's own ceiling; Pro/Enterprise support configuring
// higher, but this repo has no record of which plan it's actually deployed
// on -- see the P1-12 verification note below for why a higher number is
// not safe to guess). Declaring it explicitly here means this route is
// bounded by a value we know is valid everywhere, instead of silently
// inheriting whatever Vercel's un-set-maxDuration default happens to be for
// the account this ends up deployed to.
//
// This does NOT make every retry path fit inside 60s: worst case (both
// Gemini HTTP attempts slow on both generation attempts, both needing an
// image-URL download) this route's own bounded-but-generous retry/timeout
// budget (MAX_GEMINI_ATTEMPTS x two 60s fetches each, x up to two
// generation attempts, x a 60s image download per attempt) sums to several
// minutes -- see that arithmetic spelled out where MAX_GEMINI_ATTEMPTS is
// defined below. A pathological run can still be killed by the platform
// before exhausting its retry budget; what this DOES guarantee is that the
// platform will always terminate the request at a known, finite point
// (60s) rather than the request running unbounded, and that every
// individual network call inside it (Gemini, and the generated-image
// download) already carries its own AbortSignal.timeout well under that.
export const maxDuration = 60;

const PRODUCTS = ["FITTED", "OVERSIZED"] as const;
const COLORS = ["BLACK", "WHITE"] as const;

function numValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asEnum<T extends readonly string[]>(value: unknown, allowed: T): T[number] | null {
  if (typeof value !== "string") return null;
  return (allowed as readonly string[]).includes(value) ? (value as T[number]) : null;
}

type ParsedGeminiImage = {
  data?: string;
  mimeType: string;
  url?: string;
  location: string;
};

// Google's endpoint, or (non-production only, loopback only) the local test stub -- see src/lib/mockups/gemini-endpoint.ts.
const GEMINI_INTERACTIONS_ENDPOINT = resolveGeminiEndpoint(process.env);
const DEFAULT_GEMINI_IMAGE_MODEL = "gemini-3.1-flash-image";

// Gemini occasionally returns its own internal "Deadline expired before
// operation could complete" error -- a transient timeout on Google's side
// that arrives as a normal HTTP error response, not a network failure or a
// timeout on our end (our own AbortSignal below never fires for this;
// Gemini responds well within it). This is a known-retryable failure
// class, so a single bounded retry is attempted before surfacing it.
// Deliberately narrow: 5xx / a "deadline"-mentioning error body only.
// Non-retryable failures (bad request, blocked prompt, bad API key, etc.)
// are returned immediately on the first attempt, exactly as before.
//
// Worst-case total wall time this budget can spend below (all bounded, none
// of it can hang past its own AbortSignal, but the SUM is what matters
// against the route's maxDuration above): the outer "regenerate on bad
// bbox" loop runs at most MAX_GEMINI_ATTEMPTS generation attempts; each one
// runs its own inner HTTP-retry loop of up to MAX_GEMINI_ATTEMPTS calls (60s
// AbortSignal each) plus one GEMINI_RETRY_DELAY_MS pause between them, and,
// on success, at most one 60s-bounded fetch of the returned image URL.
// With MAX_GEMINI_ATTEMPTS=2: 2 generation attempts x (2 x 60s Gemini call +
// 1.5s delay + 60s image download) ~= 363s worst case -- higher than this
// route's 60s maxDuration. That is a known, accepted gap: the platform will
// terminate a pathological run before this budget is exhausted rather than
// this handler hanging forever, but a run that's merely slow (not stuck)
// can still be cut off before its last retry would have succeeded. Closing
// that gap means either lowering this retry budget or raising maxDuration,
// both product/infra decisions outside this fix's scope -- flagged here so
// the tradeoff isn't silently invisible the next time these numbers change.
const MAX_GEMINI_ATTEMPTS = 2;
const GEMINI_RETRY_DELAY_MS = 1500;
// Longest side of each image sent to Gemini (see toGeminiSize).
const GEMINI_INPUT_MAX_SIDE = 1280;

function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown) {
  return Array.isArray(value) ? value : [];
}


function imageFromDataString(
  value: unknown,
  mimeType: string,
  location: string,
): ParsedGeminiImage | null {
  const raw = stringValue(value);
  if (!raw) return null;

  const dataUrlMatch = raw.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    return {
      data: dataUrlMatch[2],
      mimeType: dataUrlMatch[1],
      location,
    };
  }

  if (/^https?:\/\//i.test(raw)) {
    return {
      url: raw,
      mimeType,
      location,
    };
  }

  if (!mimeType.startsWith("image/")) return null;

  return { data: raw, mimeType, location };
}

function mimeTypeFromBlock(block: Record<string, unknown>) {
  const explicitMimeType =
    stringValue(block.mime_type) ??
    stringValue(block.mimeType) ??
    stringValue(block.media_type) ??
    stringValue(block.mediaType) ??
    stringValue(block.contentType) ??
    stringValue(block.content_type);

  if (explicitMimeType?.startsWith("image/")) return explicitMimeType;

  const type = stringValue(block.type);
  if (type?.startsWith("image/")) return type;

  return "image/jpeg";
}

function imageFromBlock(value: unknown, location: string): ParsedGeminiImage | null {
  if (typeof value === "string") {
    return imageFromDataString(value, "image/jpeg", location);
  }

  const block = asRecord(value);
  if (!block) return null;

  const nestedImage =
    imageFromBlock(block.inlineData, `${location}.inlineData`) ??
    imageFromBlock(block.inline_data, `${location}.inline_data`) ??
    imageFromBlock(block.output_image, `${location}.output_image`) ??
    imageFromBlock(block.outputImage, `${location}.outputImage`) ??
    imageFromBlock(block.generatedImage, `${location}.generatedImage`) ??
    imageFromBlock(block.generated_image, `${location}.generated_image`);

  if (nestedImage) return nestedImage;

  const mimeType = mimeTypeFromBlock(block);
  const directData =
    block.data ??
    block.bytesBase64Encoded ??
    block.bytes_base64_encoded ??
    block.imageBytes ??
    block.image_bytes ??
    block.imageData ??
    block.image_data ??
    block.base64Data ??
    block.base64_data ??
    block.base64 ??
    block.b64_json;

  const directImage = imageFromDataString(directData, mimeType, location);
  if (directImage) return directImage;

  const directUrl =
    block.url ??
    block.uri ??
    block.imageUrl ??
    block.image_url ??
    block.outputUrl ??
    block.output_url;

  return imageFromDataString(directUrl, mimeType, location);
}

function imageFromGeneratedImages(value: unknown, location: string) {
  const images = asArray(value);

  for (let index = 0; index < images.length; index += 1) {
    const image = imageFromBlock(images[index], `${location}[${index}]`);
    if (image) return image;
  }

  return null;
}

function imageFromCandidates(value: unknown) {
  const candidates = asArray(value);

  for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
    const candidate = asRecord(candidates[candidateIndex]);
    if (!candidate) continue;

    const directCandidateImage =
      imageFromBlock(candidate.output_image, `candidates[${candidateIndex}].output_image`) ??
      imageFromBlock(candidate.outputImage, `candidates[${candidateIndex}].outputImage`) ??
      imageFromBlock(candidate.image, `candidates[${candidateIndex}].image`);
    if (directCandidateImage) return directCandidateImage;

    const content = asRecord(candidate.content);
    const parts = asArray(content?.parts ?? candidate.parts);

    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      const part = parts[partIndex];
      const baseLocation = `candidates[${candidateIndex}].content.parts[${partIndex}]`;
      const image = imageFromBlock(part, baseLocation);
      if (image) return image;
    }
  }

  return null;
}

function imageFromInteractionSteps(value: unknown) {
  const steps = asArray(value);

  for (let stepIndex = steps.length - 1; stepIndex >= 0; stepIndex -= 1) {
    const step = asRecord(steps[stepIndex]);
    if (!step || stringValue(step.type) !== "model_output") continue;

    const contentBlocks = asArray(step.content ?? step.output ?? step.outputs);
    for (let blockIndex = contentBlocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const image = imageFromBlock(
        contentBlocks[blockIndex],
        `steps[${stepIndex}].content[${blockIndex}]`,
      );
      if (image) return image;
    }
  }

  for (let stepIndex = steps.length - 1; stepIndex >= 0; stepIndex -= 1) {
    const step = asRecord(steps[stepIndex]);
    if (!step) continue;

    const contentBlocks = asArray(step.content ?? step.output ?? step.outputs);
    for (let blockIndex = contentBlocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const image = imageFromBlock(
        contentBlocks[blockIndex],
        `steps[${stepIndex}].content[${blockIndex}]`,
      );
      if (image) return image;
    }
  }

  return null;
}

function imageFromAnySupportedShape(
  value: unknown,
  location = "response",
  seen = new Set<unknown>(),
): ParsedGeminiImage | null {
  if (!value || typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);

  const direct = imageFromBlock(value, location);
  if (direct) return direct;

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const image = imageFromAnySupportedShape(
        value[index],
        `${location}[${index}]`,
        seen,
      );
      if (image) return image;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const image = imageFromAnySupportedShape(record[key], `${location}.${key}`, seen);
    if (image) return image;
  }

  return null;
}

function generatedImageFromResponse(value: unknown) {
  const root = asRecord(value);
  if (!root) return null;

  return (
    imageFromBlock(root.output_image, "output_image") ??
    imageFromBlock(root.outputImage, "outputImage") ??
    imageFromBlock(root.image, "image") ??
    imageFromGeneratedImages(root.generatedImages, "generatedImages") ??
    imageFromGeneratedImages(root.generated_images, "generated_images") ??
    imageFromInteractionSteps(root.steps) ??
    imageFromCandidates(root.candidates) ??
    imageFromAnySupportedShape(root)
  );
}

function textFromResponsePart(value: unknown) {
  const part = asRecord(value);
  if (!part) return null;
  return stringValue(part.text) ?? stringValue(part.output_text) ?? stringValue(part.outputText);
}

function geminiTextOutput(value: unknown) {
  const root = asRecord(value);
  if (!root) return null;

  const textValues: string[] = [];
  const rootText =
    stringValue(root.output_text) ??
    stringValue(root.outputText) ??
    stringValue(root.text);
  if (rootText) textValues.push(rootText);

  for (const step of asArray(root.steps)) {
    const stepRecord = asRecord(step);
    const contentBlocks = asArray(stepRecord?.content ?? stepRecord?.output ?? stepRecord?.outputs);
    for (const block of contentBlocks) {
      const text = textFromResponsePart(block);
      if (text) textValues.push(text);
    }
  }

  for (const candidate of asArray(root.candidates)) {
    const candidateRecord = asRecord(candidate);
    const content = asRecord(candidateRecord?.content);
    const parts = asArray(content?.parts ?? candidateRecord?.parts);
    for (const part of parts) {
      const text = textFromResponsePart(part);
      if (text) textValues.push(text);
    }
  }

  return textValues.length ? textValues.join("\n").trim() : null;
}

// Shown to customers instead of any technical error (logged separately).
const PREVIEW_FAILED_MESSAGE = "We couldn't create your preview. Please try again.";

function geminiFailureMessage(responseBody: string, statusText?: string) {
  const parsed = parseGeminiJson(responseBody);
  const parsedError = geminiErrorFromData(parsed);
  if (parsedError) return `Gemini failed: ${parsedError}`;

  const trimmedBody = responseBody.trim();
  if (trimmedBody) return `Gemini failed: ${trimmedBody}`;

  return statusText ? `Gemini failed: ${statusText}` : "Gemini failed.";
}

function geminiNoImageMessage(value: unknown) {
  const parsedError = geminiErrorFromData(value);
  if (parsedError) return `Gemini failed: ${parsedError}`;

  const textOutput = geminiTextOutput(value);
  if (textOutput) return `Gemini returned text instead of a mockup image: ${textOutput}`;

  return "Gemini returned no mockup image in any supported image response field.";
}

function logGeminiResponse({
  model,
  status,
  statusText,
  body,
  parsedImageLocation,
}: {
  model: string;
  status: number;
  statusText: string;
  body: string;
  parsedImageLocation: string | null;
}) {
  console.info("Nano Banana selected model:", model);
  console.info("Nano Banana Gemini response status:", {
    status,
    statusText,
  });
  // A successful response embeds the generated image as base64 (hundreds of
  // KB) -- keep only the head, which is enough to read status/usage/errors.
  const MAX_LOGGED_BODY_CHARS = 600;
  console.info(
    "Nano Banana Gemini response body:",
    body.length > MAX_LOGGED_BODY_CHARS
      ? `${body.slice(0, MAX_LOGGED_BODY_CHARS)}...[truncated, ${body.length} chars total]`
      : body,
  );
  console.info("Nano Banana parsed image location:", parsedImageLocation);
}

// One HTTP call to Gemini for an image, with the bounded inner retry for transient (5xx / "deadline") failures. Returns the
// image bytes, or a Response for the terminal failure so the caller can pass it on as it is.
async function callGeminiImage(apiKey: string, model: string, requestBody: string): Promise<Buffer | Response> {
  let geminiRes: Response;
  let responseBody: string;
  for (let attempt = 1; ; attempt++) {
    geminiRes = await fetch(GEMINI_INTERACTIONS_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: requestBody,
      signal: AbortSignal.timeout(60_000),
    });
    responseBody = await geminiRes.text();

    if (geminiRes.ok) break;

    const retryable = isRetryableGeminiFailure(geminiRes.status, responseBody);
    if (!retryable || attempt >= MAX_GEMINI_ATTEMPTS) {
      logGeminiResponse({ model, status: geminiRes.status, statusText: geminiRes.statusText, body: responseBody, parsedImageLocation: null });
      // The technical detail is logged above; the customer only ever
      // sees the friendly message.
      console.error("[mockup] Gemini request failed:", geminiFailureMessage(responseBody, geminiRes.statusText));
      return apiError(PREVIEW_FAILED_MESSAGE, geminiRes.status >= 400 && geminiRes.status < 600 ? geminiRes.status : 502);
    }

    await new Promise((resolve) => setTimeout(resolve, GEMINI_RETRY_DELAY_MS));
  }

  const data = parseGeminiJson(responseBody);
  const generated = generatedImageFromResponse(data);

  if (!generated) {
    logGeminiResponse({ model, status: geminiRes.status, statusText: geminiRes.statusText, body: responseBody, parsedImageLocation: null });
    console.error("[mockup] Gemini returned no image:", geminiNoImageMessage(data));
    return apiError(PREVIEW_FAILED_MESSAGE, 500);
  }

  logGeminiResponse({ model, status: geminiRes.status, statusText: geminiRes.statusText, body: responseBody, parsedImageLocation: generated.location });

  if (generated.url) {
    // Was previously unbounded -- an unresponsive/slow host serving
    // Gemini's returned image URL could hang this request indefinitely,
    // on top of (and independent from) the bounded Gemini call/retry
    // budget above. Bounded to the same 60s per-call ceiling used for
    // the Gemini request itself.
    const remoteRes = await fetch(generated.url, { signal: AbortSignal.timeout(60_000) });
    if (!remoteRes.ok) {
      console.error("[mockup] Could not download the generated garment image.");
      return apiError(PREVIEW_FAILED_MESSAGE, 502);
    }
    const remoteBytes = new Uint8Array(await remoteRes.arrayBuffer());
    return Buffer.from(remoteBytes);
  }
  if (generated.data) {
    return Buffer.from(generated.data, "base64");
  }
  console.error("[mockup] Gemini returned no image:", geminiNoImageMessage(data));
    return apiError(PREVIEW_FAILED_MESSAGE, 500);
}

// Gemini "print" step (see src/studio/render/gemini-print.ts). Returns the image with the refined print spliced in, or null
// when Gemini failed or changed the design (the caller then keeps the exact composite).
async function refinePrintWithGemini(
  composite: Buffer,
  frames: Array<{ left: number; top: number; width: number; height: number }>,
  ctx: { product: string; color: string; side: "front" | "back" },
): Promise<Buffer | null> {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return null;
    const model = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_GEMINI_IMAGE_MODEL;
    const meta = await sharp(composite).metadata();
    if (!meta.width || !meta.height) return null;
    // What Gemini sees (print + fabric around it) and the smaller area that is actually replaced.
    const sendRegion = printRegion(frames, meta.width, meta.height, 0.12);
    const spliceRegion = printRegion(frames, meta.width, meta.height, 0.04);
    const crop = await sharp(composite).extract(sendRegion).flatten({ background: "#ffffff" }).png().toBuffer();
    const frame = squareFrameFor(sendRegion.width, sendRegion.height);
    const padded = await padCropToSquare(crop, frame);
    const small = await sharp(padded)
      .resize({ width: GEMINI_INPUT_MAX_SIDE, height: GEMINI_INPUT_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 3 })
      .toBuffer();
    const body = JSON.stringify({
      model,
      input: [
        { type: "text", text: printRefinePrompt({ product: ctx.product, color: ctx.color, view: ctx.side }) },
        { type: "image", mime_type: "image/png", data: small.toString("base64") },
      ],
      response_format: { type: "image", mime_type: "image/jpeg" },
      generation_config: { temperature: 0 },
    });
    const answer = await callGeminiImage(apiKey, model, body);
    if (answer instanceof Response) return null;
    const refinedCrop = await cropOutOfSquare(answer, frame);
    const check = await printWasPreserved(crop, refinedCrop);
    if (!check.ok) {
      console.warn("[mockup] Gemini changed the print; keeping the exact composite.", check);
      return null;
    }
    const inner = await sharp(refinedCrop).extract(relativeRect(sendRegion, spliceRegion)).png().toBuffer();
    return await spliceRefined(composite, inner, spliceRegion);
  } catch (err) {
    console.error("[mockup] Gemini print step failed; keeping the exact composite:", err);
    return null;
  }
}

export async function POST(req: Request) {
  try {
    // M3: who is calling comes from the DATABASE (blocked -> signed out, current role), never from the session token's frozen claims.
    const actor = await resolveMockupActor();

    // M8: this route spends Gemini credit, and Gemini is the only way a mockup is made, so it is for signed-in customers only:
    // a guest gets 401 (the Studio asks them to sign in). There is no other mockup route and no fallback.
    // Photo previews cost no Gemini credit and refresh on their own after each design change, so they get their own,
    // wider limit; the daily AI cost caps below only apply when Gemini is really called.
    const paidShopper = paidPreviewFor(Boolean(actor.userId));
    const gate = aiMockupSignInGate(actor, { paid: paidShopper });
    if (!gate.ok) return apiError(gate.message, gate.status);
    const body = await readJsonObject(req);
    if (!body) return apiError("Invalid JSON body.", 400);
    // "quick": in gemini-print mode the Studio first asks for the exact composite, to show at once while Gemini works.
    const useGemini = paidShopper && !(body.quick === true && usesGeminiPrint());
    const limit = useGemini
      ? await rateLimit(req, `mockups:ai:${actor.userId}`, 20, 10 * 60 * 1000)
      : await rateLimit(req, `mockups:photo:${actor.userId ?? "guest"}`, 120, 10 * 60 * 1000);
    if (!limit.ok) {
      return apiError("Too many AI mockup requests. Please try again later.", 429, rateLimitHeaders(limit));
    }

    // artworkTransform is ephemeral client state (never persisted to
    // BuildDraft), so the server cannot know the CURRENT Studio transform
    // any other way. This is what guarantees the AI Mockup always
    // corresponds to the exact current Studio state at the moment Generate
    // is clicked -- there is no stored id to go stale, because nothing
    // about placement/geometry is read from a previous request.
    const buildId = stringValue(body.buildId);
    const draftId = stringValue(body.draftId);
    const product = asEnum(body.product, PRODUCTS);
    const color = asEnum(body.color, COLORS);

    if (!buildId || !draftId) {
      return apiError("Missing buildId or draftId.", 400);
    }
    if (!product) return apiError("Missing or invalid product.", 400);
    if (!color) return apiError("Missing or invalid color.", 400);

    // Multi-artwork: `layers` (all on one garment side) -- one AI mockup per
    // side. The original single-artwork shape (assetId + placement +
    // x/y/scale/rotation) is still accepted as a one-layer design.
    let layers: ArtworkLayer[];
    if (Array.isArray(body.layers)) {
      layers = normalizeArtworkLayers(body.layers);
    } else {
      const assetId = stringValue(body.assetId);
      const placementInput = asEnum(body.placement, PLACEMENTS) as PlacementKey | null;
      const x = numValue(body.x);
      const y = numValue(body.y);
      const scale = numValue(body.scale);
      if (!assetId) return apiError("Missing assetId.", 400);
      if (!placementInput) return apiError("Missing or invalid placement.", 400);
      if (x === null || y === null || scale === null) {
        return apiError("Missing artwork transform (x, y, scale).", 400);
      }
      layers = normalizeArtworkLayers([
        { assetId, placement: placementInput, x, y, scale, rotation: numValue(body.rotation) ?? 0 },
      ]);
    }
    if (!layers.length) return apiError("No artwork to render.", 400);
    const sides = sidesWithLayers(layers);
    if (sides.length !== 1) {
      return apiError("All artworks in one AI mockup must be on the same side.", 400);
    }
    const side = sides[0];
    // The first layer stands in for "the" placement/asset wherever a single
    // one is needed (bbox detection hints, blank-garment prompt, the
    // Mockup row's legacy assetId column).
    const placement = layers[0].placement;
    const assetId = layers[0].assetId;

    const assetIds = [...new Set(layers.map((layer) => layer.assetId))];
    const assets = await prisma.asset.findMany({
      where: { id: { in: assetIds }, buildId },
      select: { id: true, build: { select: { id: true, userId: true } } },
    });
    if (assets.length !== assetIds.length) {
      return apiError("Artwork asset not found.", 404);
    }

    // A guest's design that was added to the bag is copied onto their guest-shopper account (signed cookie), so a guest is
    // checked as that account. Only in free photo mode: Gemini (paid) needs a real sign-in (checked above).
    const accessUserId = actor.userId ?? (useGemini ? null : await getGuestShopperId());
    const allowed =
      actor.isAdmin || (await canAccessBuild(accessUserId, assets[0].build));
    if (!allowed) {
      return apiError("Forbidden.", 403);
    }

    // The draft the result is written to must belong to THIS build. `draftId` comes from the client, and the mockup is saved
    // with `BuildDraft.update({ id: draftId })`: without this check a caller who may use build A could name build B's draft and
    // overwrite its mockup pointer.
    const draftOwned = await prisma.buildDraft.findFirst({ where: { id: draftId, buildId }, select: { id: true } });
    if (!draftOwned) return apiError("Draft not found.", 404);

    // M8: daily cost caps, counted only for requests that passed authorization. Per user first (so one user hitting their cap
    // does not use up the store-wide budget), then store-wide. Both are shared across serverless instances (database-backed).
    if (useGemini) {
      const caps = parseAiMockupCaps(process.env);
      const userDay = await rateLimitByKey("mockups:ai-day:user", actor.userId as string, caps.perUserPerDay, AI_MOCKUP_DAY_MS);
      if (!userDay.ok) return apiError(AI_MOCKUP_USER_LIMIT_MESSAGE, 429, rateLimitHeaders(userDay));
      const globalDay = await rateLimitByKey("mockups:ai-day:global", "all", caps.globalPerDay, AI_MOCKUP_DAY_MS);
      if (!globalDay.ok) {
        console.error("[mockup] Store-wide daily AI mockup cap reached", { cap: caps.globalPerDay });
        return apiError(AI_MOCKUP_GLOBAL_LIMIT_MESSAGE, 503, rateLimitHeaders(globalDay));
      }
    }

    // The fingerprint for this exact state (same fixed
    // dpi baseline) -- the client compares both mockups against one value.
    const fingerprint = sideFingerprint({ layers, product, color, dpi: BASELINE_RENDER_DPI }) as string;

    const template = await loadTemplateBuffer(product, color, side);

    let templateMeta: Metadata;
    try {
      templateMeta = await sharp(template).metadata();
    } catch {
      throw new RendererError("Could not read the garment template or artwork image.", 500);
    }
    if (!templateMeta.width || !templateMeta.height) {
      throw new RendererError("Garment template image is missing dimensions.", 500);
    }

    // Per artwork: the ORIGINAL bytes (only ever used by the local Sharp
    // post-compositor), the TRIMMED buffer Gemini receives, and the geometry
    // resolved once via the canonical resolvePlacement -- same steps as the
    // single-artwork flow always used, just repeated per layer.
    const prints: Array<{
      layer: ArtworkLayer;
      artwork: Buffer;
      trimmed: Buffer;
      resolved: ReturnType<typeof resolvePlacement>;
    }> = [];
    for (const layer of layers) {
      const stored = await getArtwork(layer.assetId);
      if (!stored) {
        return apiError("Artwork file missing.", 404);
      }
      // Fix List 8.5: phone photos uploaded before the rotation was baked in at upload still carry the EXIF flag.
      const orientation = (await sharp(stored).metadata().catch(() => null))?.orientation ?? 1;
      const artwork = orientation > 1 ? await sharp(stored).rotate().png().toBuffer() : stored;
      let artworkMeta: Metadata;
      try {
        artworkMeta = await sharp(artwork).metadata();
      } catch {
        throw new RendererError("Could not read the garment template or artwork image.", 500);
      }
      if (!artworkMeta.width || !artworkMeta.height) {
        throw new RendererError("Artwork image is missing dimensions.", 400);
      }
      const trimmed = await trimToVisibleBounds(artwork);
      const trimmedMeta = await sharp(trimmed).metadata();
      prints.push({
        layer,
        artwork,
        trimmed,
        resolved: resolvePlacement({
          product,
          color,
          placement: layer.placement,
          transform: { x: layer.x, y: layer.y, scale: layer.scale, rotation: layer.rotation },
          templateWidth: templateMeta.width,
          templateHeight: templateMeta.height,
          artworkWidth: trimmedMeta.width ?? artworkMeta.width,
          artworkHeight: trimmedMeta.height ?? artworkMeta.height,
        }),
      });
    }

    // Only used when NEXT_PUBLIC_MOCKUP_BASE="gemini": Gemini redraws the blank garment and the result is spliced back.
    const geminiBlankBase = async (templateWidth: number): Promise<{ base: Buffer; prompt: string } | Response> => {
      // The template's own subject bbox (model + garment) -- detected once
      // here since it only depends on the template, which is fixed for this
      // request. Unlike the old design (send Gemini the WHOLE photo and remap
      // its output back via a SECOND bbox detection), this bbox now defines
      // the ONLY region Gemini is allowed to touch: everything outside it
      // (background, and anything not caught in the subject's own bounding
      // rectangle) is spliced back from the pixel-identical original after
      // generation. That is what guarantees the background never changes and
      // removes the whole "Gemini reframed/rescaled the shot" failure class --
      // there is no second bbox to detect or remap against because the
      // output canvas is byte-identical to the template outside this
      // rectangle, and exactly `templateGarmentBBox` in size/position inside
      // it, by construction (see the resize-back-to-bbox step below).
      const templateGarmentBBox = await detectGarmentBBox(template, {
        role: "template",
        product,
        color,
        placement,
      });

      const apiKeyRaw = process.env.GEMINI_API_KEY?.trim();
      if (!apiKeyRaw) {
        console.error("[mockup] Missing GEMINI_API_KEY.");
        return apiError(PREVIEW_FAILED_MESSAGE, 500);
      }
      // Re-bound to a definite (non-optional) type -- TS can't narrow a
      // captured outer `const` across the nested callGemini() closure below,
      // so without this every call site inside it would still see `string |
      // undefined` despite the guard above having already returned.
      const apiKey: string = apiKeyRaw;

      const model = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_GEMINI_IMAGE_MODEL;

      // Only the subject-bbox CROP of the template is sent to Gemini -- not
      // the full photo. Whatever Gemini does to background pixels inside this
      // crop is irrelevant, since only the region strictly inside
      // templateGarmentBBox gets pasted back onto the untouched original
      // template afterward (background outside it never reaches Gemini at
      // all, so it cannot possibly change).
      const templateCrop = await sharp(template)
        .extract({
          left: templateGarmentBBox.left,
          top: templateGarmentBBox.top,
          width: templateGarmentBBox.width,
          height: templateGarmentBBox.height,
        })
        // Flatten the photo's transparent background onto white before Gemini
        // sees it: it answers with an opaque JPEG, and transparent input comes
        // back black (see restoreTemplateAlpha, which restores it afterwards).
        .flatten({ background: "#ffffff" })
        .png()
        .toBuffer();

      // Gemini always answers with a SQUARE image, so it is sent the crop
      // centred on a white square (INPUT 1) and the crop is cut back out of its
      // square answer -- see squareFrameFor in composite.ts. Nothing is ever
      // stretched, whatever the garment photo's shape.
      const frame = squareFrameFor(templateGarmentBBox.width, templateGarmentBBox.height);
      const geminiGarmentInput = await padCropToSquare(templateCrop, frame);

      const prompt = blankGarmentPrompt({ product, color, placement });

      // Gemini receives only the clean garment crop. The request body is built
      // once and reused verbatim across retry attempts.
      // Gemini answers at ~1K regardless of what it is sent, and the answer is
      // scaled back to the template's size (cropOutOfSquare), so the
      // full-resolution crop is downscaled to keep the upload fast.
      const geminiGarmentSmall = await sharp(geminiGarmentInput)
        .resize({ width: GEMINI_INPUT_MAX_SIDE, height: GEMINI_INPUT_MAX_SIDE, fit: "inside", withoutEnlargement: true })
        .png({ compressionLevel: 3 })
        .toBuffer();
      const blankRequestBody = JSON.stringify({
        model,
        input: [
          { type: "text", text: prompt },
          { type: "image", mime_type: "image/png", data: geminiGarmentSmall.toString("base64") },
        ],
        response_format: { type: "image", mime_type: "image/jpeg" },
        generation_config: { temperature: 0 },
      });

      // One HTTP call to Gemini, with the bounded inner retry for transient
      // (5xx/"deadline") failures -- shared by both the "let Gemini print it"
      // attempt and the flat-composite fallback below, so neither path
      // duplicates this retry logic. Throws RendererError (via apiError being
      // returned directly for the non-retryable/final case is handled by the
      // caller instead, since only the caller knows which fallback, if any,
      // should run next) -- actually returns a Response for the terminal
      // failure case so the caller can propagate it as-is.
      const callGemini = (requestBody: string) => callGeminiImage(apiKey, model, requestBody);

      // The print itself is NEVER drawn by Gemini. Gemini only makes the BLANK
      // garment photorealistic (a single simple image: no artwork to compose,
      // nothing to misplace); the real artwork is then pasted at the exact
      // resolved geometry with the garment's own shading (compositeArtworkOntoBase).
      // That is what guarantees the artwork is pixel-identical to what the
      // customer uploaded and sits exactly where Studio placed it, on every
      // placement, every time -- a generative print can drift, resize, warp or
      // re-draw the design, so it is not used.
      const blankCandidate = await callGemini(blankRequestBody);
      if (blankCandidate instanceof Response) return blankCandidate;

      // Gemini answers with a square; cut the original crop back out of it and
      // splice it into the untouched template (background stays byte-identical).
      const resizedBlankCrop = await cropOutOfSquare(blankCandidate, frame);
      const splicedBlank = await sharp(template)
        .composite([{ input: resizedBlankCrop, left: templateGarmentBBox.left, top: templateGarmentBBox.top }])
        .png()
        .toBuffer();
      const base = await restoreTemplateAlpha(await removeWhiteSpill(splicedBlank, template), template);
      return { base, prompt };
    };

    let finalImage: Buffer = template;
    let usedPrompt: string | null = null;
    let usedModel = "photo-composite";
    if (useGemini && !usesGeminiPrint()) {
      const generatedBase = await geminiBlankBase(templateMeta.width);
      if (generatedBase instanceof Response) return generatedBase;
      finalImage = generatedBase.base;
      usedPrompt = generatedBase.prompt;
      usedModel = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_GEMINI_IMAGE_MODEL;
    }

    // Enlarge the finished garment photo once (lanczos3), then composite each
    // artwork from its ORIGINAL pixels directly at the larger size, so the
    // print stays crisp. Placement is the same geometry, scaled.
    // The target is the canonical reference width for this garment side times
    // MOCKUP_OUTPUT_SCALE, so the front and back mockups of one design come out
    // the same size whatever the photo's own native width.
    const outputFactor = (getTemplateReferenceWidth(product, side) / templateMeta.width) * MOCKUP_OUTPUT_SCALE;
    finalImage = await sharp(finalImage)
      .resize({
        width: Math.round(templateMeta.width * outputFactor),
        height: Math.round(templateMeta.height * outputFactor),
        fit: "fill",
        kernel: "lanczos3",
      })
      .png()
      .toBuffer();
    for (const print of prints) {
      finalImage = await compositeArtworkOntoBase(
        finalImage,
        print.artwork,
        scaleResolvedPlacement(print.resolved, outputFactor),
      );
    }

    // "gemini-print": the exact print is already on the photo. Gemini only makes it look printed on the fabric, inside a crop
    // around the print; the answer is used only if it still shows the same print in the same place, otherwise the exact
    // composite stays as it is. Nothing outside the print frame is ever changed.
    if (useGemini && usesGeminiPrint()) {
      const refined = await refinePrintWithGemini(finalImage, prints.map((p) => scaleResolvedPlacement(p.resolved, outputFactor).clip!), { product, color, side });
      if (refined) {
        finalImage = refined;
        usedModel = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_GEMINI_IMAGE_MODEL;
      }
    }

    // Stored compressed (WebP, <=1600px): the PNG straight out of the
    // compositor is several MB per mockup.
    const compressedMockup = await compressMockupImage(finalImage, "image/png", MOCKUP_MAX_SIDE);
    finalImage = compressedMockup.data;
    const storedMimeType = validateMockupData(finalImage, compressedMockup.mimeType);

    const mockup = await upsertMockupForDraft(draftId, {
      buildId,
      assetId,
      mimeType: storedMimeType,
      data: finalImage,
      fingerprint,
      model: usedModel,
      placement: layers.map((layer) => layer.placement).join(","),
      prompt: usedPrompt,
      side,
    });

    return apiOk({
      imageUrl: mockup.url,
      mockupId: mockup.id,
      model: usedModel,
      fingerprint,
      side,
    });
  } catch (err: unknown) {
    // The technical reason is logged; customers only see the friendly message.
    console.error("[mockup] Preview generation failed:", err);
    if (err instanceof RendererError) {
      return apiError(PREVIEW_FAILED_MESSAGE, err.status);
    }

    return apiError(PREVIEW_FAILED_MESSAGE, 500);
  }
}
