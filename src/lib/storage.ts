import { createHash, randomUUID } from "node:crypto";
import { prisma } from "src/lib/prisma";
import sharp from "sharp";
import { isSvgContentSafe } from "src/lib/svg-safety";
import { artworkExceedsDimensionLimits } from "src/lib/artwork-limits";

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
]);
// Safety ceiling only (Fix List 4.2 asked for no size limit): far above any print file.
const MAX_ARTWORK_BYTES = 90 * 1024 * 1024;

function normalizeArtworkMimeType(mimeType: string) {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized === "image/jpg" || normalized === "image/pjpeg") return "image/jpeg";
  return normalized;
}

export function hashArtworkData(data: Buffer | Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

export function looksLikeAllowedArtwork(buffer: Buffer, mimeType: string) {
  if (mimeType === "image/png") {
    return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
  }
  if (mimeType === "image/svg+xml") {
    const text = buffer.subarray(0, 2048).toString("utf8").trimStart().toLowerCase();
    return text.startsWith("<svg") || (text.startsWith("<?xml") && text.includes("<svg"));
  }
  return false;
}

// P2-9: see src/lib/svg-safety.ts for the full rationale -- raw,
// unsanitized user-uploaded SVGs flow from here into sharp()
// (src/studio/render/engines/sharp-renderer.ts, composite.ts) for
// server-side print-mockup rasterization via libvips/librsvg.

// A file refused on purpose (wrong type, too big, content that does not match, an unsafe SVG...). Its message is written for the
// customer. The upload action RETURNS it instead of throwing it: in a production build Next replaces the message of any error thrown by
// a server action with a generic one, so the customer would never see the reason.
export class ArtworkRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtworkRejectedError";
  }
}

export async function uploadArtwork(file: File) {
  const contentType = normalizeArtworkMimeType(file.type);

  if (!ALLOWED_MIME_TYPES.has(contentType)) {
    throw new ArtworkRejectedError("Artwork must be PNG, JPG, WEBP, or SVG.");
  }
  if (file.size <= 0 || file.size > MAX_ARTWORK_BYTES) {
    throw new ArtworkRejectedError("This file is too large to upload (over 90 MB).");
  }

  let buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.byteLength <= 0 || buffer.byteLength > MAX_ARTWORK_BYTES) {
    throw new ArtworkRejectedError("This file is too large to upload (over 90 MB).");
  }
  if (!looksLikeAllowedArtwork(buffer, contentType)) {
    throw new ArtworkRejectedError("Artwork file content does not match its file type.");
  }
  if (contentType !== "image/svg+xml") {
    // Header-only read (cheap). If the dimensions can't be read the file is
    // left to fail later exactly as before; only known-oversized is refused.
    const meta = await sharp(buffer).metadata().catch(() => null);
    if (meta?.width && meta?.height && artworkExceedsDimensionLimits(meta.width, meta.height)) {
      throw new ArtworkRejectedError("Artwork image is too large in pixels. Please use an image up to 6000 x 6000 pixels.");
    }
    // Fix List 8.2: the header can be fine while the picture itself is damaged; decode it once so it is refused here.
    await sharp(buffer, { limitInputPixels: false })
      .stats()
      .catch(() => {
        throw new ArtworkRejectedError("This picture is damaged and can't be used. Please try another PNG or JPG.");
      });
    // Fix List 6.1: phone photos carry an EXIF "orientation" flag instead of upright pixels. Browsers honour the flag
    // but the server-side mockup renderer does not, so the print came out sideways. Bake the rotation in once here.
    if (meta?.orientation && meta.orientation > 1) {
      const upright = sharp(buffer).rotate();
      const rotated = await (meta.format === "png" ? upright.png() : meta.format === "webp" ? upright.webp({ quality: 95 }) : upright.jpeg({ quality: 95 }))
        .toBuffer()
        .catch(() => null);
      if (rotated) buffer = rotated;
    }
  }
  if (contentType === "image/svg+xml" && !isSvgContentSafe(buffer)) {
    throw new ArtworkRejectedError("This SVG file contains unsupported content (scripts, external references, or embedded elements) and cannot be uploaded.");
  }

  const id = randomUUID();

  return {
    id,
    contentType,
    fileSize: buffer.byteLength,
    data: buffer,
    artworkSha256: hashArtworkData(buffer),
    uploadedAt: new Date(),
    url: `/api/assets/${id}/file`,
  };
}

export async function getArtwork(assetId: string): Promise<Buffer | null> {
  if (!assetId) return null;

  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    select: { artworkData: true },
  });

  return asset?.artworkData ? Buffer.from(asset.artworkData) : null;
}

const ALLOWED_MOCKUP_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
]);

export function looksLikeAllowedMockup(buffer: Buffer, mimeType: string) {
  if (mimeType === "image/png") {
    return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === "image/jpeg" || mimeType === "image/jpg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

export function normalizeMockupMimeType(mimeType: string) {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized === "image/jpg" || normalized === "image/pjpeg") return "image/jpeg";
  return normalized;
}

export function validateMockupData(buffer: Buffer, mimeType: string) {
  const normalized = normalizeMockupMimeType(mimeType);
  if (!ALLOWED_MOCKUP_MIME_TYPES.has(normalized)) {
    throw new Error("AI mockup must be PNG, JPG, or WEBP.");
  }
  if (buffer.byteLength <= 0 || buffer.byteLength > 15 * 1024 * 1024) {
    throw new Error("AI mockup file must be 15MB or smaller.");
  }
  if (!looksLikeAllowedMockup(buffer, normalized)) {
    throw new Error("AI mockup content does not match its file type.");
  }
  return normalized;
}

export async function getMockup(mockupId: string): Promise<Buffer | null> {
  if (!mockupId) return null;

  const mockup = await prisma.mockup.findUnique({
    where: { id: mockupId },
    select: { data: true, mimeType: true },
  });

  if (!mockup?.data) return null;
  return Buffer.from(mockup.data);
}
