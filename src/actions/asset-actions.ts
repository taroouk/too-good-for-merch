// file: src/actions/asset-actions.ts
"use server";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "src/lib/prisma";
import { getUserId } from "src/studio/authz";
import { assertBuildAccess } from "src/studio/permissions";
import { ArtworkRejectedError, hashArtworkData, uploadArtwork } from "src/lib/storage";
import { clientIpFromHeaders } from "src/lib/rate-limit";
import { rateLimitByKey } from "src/lib/rate-limit-db";
import { parseCropMeta } from "src/studio/ui/modals/crop-math";
import { MAX_UPLOAD_CHUNKS, UPLOAD_ID_PATTERN } from "src/lib/upload-chunks";

// A large file arrives as chunks (app/api/uploads/chunk). Join them into one File for the normal pipeline.
async function fileFromChunks(formData: FormData, buildId: string): Promise<File | { rejected: string } | null> {
  const uploadId = String(formData.get("chunkUploadId") ?? "").trim();
  if (!uploadId) return null;
  if (!UPLOAD_ID_PATTERN.test(uploadId)) return { rejected: "Upload failed. Please try again." };
  const chunks = await prisma.uploadChunk.findMany({ where: { uploadId, buildId }, orderBy: { index: "asc" } });
  const total = chunks[0]?.total ?? 0;
  const complete = total > 0 && total <= MAX_UPLOAD_CHUNKS && chunks.length === total && chunks.every((c, i) => c.index === i && c.total === total);
  await prisma.uploadChunk.deleteMany({ where: { uploadId } });
  if (!complete) return { rejected: "Upload failed: part of the file didn't arrive. Please try again." };
  const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c.data)));
  const name = String(formData.get("fileName") ?? "artwork").slice(0, 180);
  const type = String(formData.get("mimeType") ?? "").slice(0, 120);
  return new File([bytes], name, { type });
}

// P2-8: uploads (artwork bytes -> storage + DB row) were previously
// completely unbounded per user/IP -- a compromised or scripted client
// could hammer this server action to burn storage and DB write capacity
// with no ceiling at all. Server actions don't receive a Request object,
// so the client IP is read from next/headers() instead (same trusted
// x-forwarded-for-only model as the route-handler limiter). DB-backed
// because this is a real write with real cost across every instance, not a
// cheap in-memory-only operation.
const UPLOAD_LIMIT = 30;
const UPLOAD_WINDOW_MS = 10 * 60 * 1000;

// Returns the message to show when the caller is over the limit, or null. It is RETURNED, not thrown: in a production build Next
// replaces the message of any error thrown by a server action, so the customer would never see it.
async function uploadRateLimitMessage(userId: string | null): Promise<string | null> {
  const key = userId ?? `ip:${clientIpFromHeaders(await headers())}`;
  const limit = await rateLimitByKey("asset:upload", key, UPLOAD_LIMIT, UPLOAD_WINDOW_MS);
  return limit.ok ? null : "Too many uploads. Please wait a few minutes and try again.";
}

// What a refused upload hands back to the client. Never thrown (see above); no Asset row exists for a refused file.
export type UploadRejection = { ok: false; error: string };

async function createAssetRecord(buildId: string, formData: FormData, userId: string | null) {
  const joined = await fileFromChunks(formData, buildId);
  if (joined && "rejected" in joined) return { rejected: joined.rejected } as const;
  const file = joined ?? formData.get("file");
  const uploadedFile = file instanceof File && file.size > 0 ? file : null;
  const fileName = (uploadedFile?.name ?? String(formData.get("fileName") ?? "")).trim().slice(0, 180);
  const mimeType = (uploadedFile?.type ?? String(formData.get("mimeType") ?? "")).trim().slice(0, 120) || null;
  const sizeBytesRaw = String(formData.get("sizeBytes") ?? "").trim();
  const sizeBytes = uploadedFile?.size ?? (sizeBytesRaw ? Math.max(0, Math.floor(Number(sizeBytesRaw))) : null);

  if (!fileName) return;

  // A cropped copy of an earlier upload (Canva-style crop, ArtworkCropper):
  // remember which original it came from and the window that produced it, so
  // the crop can be reopened later on the FULL original. Always links to the
  // root original, never to another crop.
  let cropSourceAssetId: string | null = null;
  let cropMeta: Prisma.InputJsonValue | undefined;
  const cropSourceRaw = String(formData.get("cropSourceAssetId") ?? "").trim().slice(0, 128);
  if (cropSourceRaw) {
    let meta = null;
    try {
      meta = parseCropMeta(JSON.parse(String(formData.get("cropMeta") ?? "")));
    } catch {
      meta = null;
    }
    if (!meta) return { rejected: "Invalid crop data." } as const;
    const source = await prisma.asset.findFirst({
      where: { id: cropSourceRaw, OR: userId ? [{ buildId }, { build: { userId } }] : [{ buildId }] },
      select: { id: true, cropSourceAssetId: true },
    });
    if (!source) return { rejected: "The original artwork for this crop was not found." } as const;
    cropSourceAssetId = source.cropSourceAssetId ?? source.id;
    cropMeta = meta as unknown as Prisma.InputJsonValue;
  }

  let stored: Awaited<ReturnType<typeof uploadArtwork>> | null = null;
  if (uploadedFile) {
    try {
      stored = await uploadArtwork(uploadedFile);
    } catch (error) {
      if (error instanceof ArtworkRejectedError) return { rejected: error.message } as const;
      throw error;
    }
  }

  return prisma.asset.create({
    data: {
      ...(stored ? { id: stored.id } : {}),
      buildId,
      fileName,
      mimeType: stored?.contentType ?? mimeType,
      sizeBytes: stored?.fileSize ?? sizeBytes,
      uploadedAt: stored?.uploadedAt,
      artworkData: stored?.data,
      artworkSha256: stored?.artworkSha256,
      storageKey: null,
      url: stored?.url ?? null,
      status: stored ? "READY" : "PENDING_UPLOAD",
      ...(cropSourceAssetId ? { cropSourceAssetId, cropMeta } : {}),
    },
    select: { id: true, buildId: true, fileName: true, url: true, artworkSha256: true, cropSourceAssetId: true, cropMeta: true },
  });
}

export async function actionCreateAssetForBuilder(
  buildId: string,
  formData: FormData,
) {
  const userId = await getUserId();
  await assertBuildAccess(userId, buildId);
  const limited = await uploadRateLimitMessage(userId);
  if (limited) return { ok: false as const, error: limited };

  const asset = await createAssetRecord(buildId, formData, userId);
  // A refused file is RETURNED ({ rejected: message }), not thrown, so its message survives a production build.
  if (asset && "rejected" in asset) return { ok: false as const, error: asset.rejected };

  revalidatePath(`/studio/projects/${buildId}/assets`);
  revalidatePath(`/studio/projects/${buildId}/designs`);

  return asset;
}

export async function actionAttachExistingAsset(
  buildId: string,
  sourceAssetId: string,
) {
  const userId = await getUserId();
  await assertBuildAccess(userId, buildId);

  const allowedSourceWhere = userId
    ? [{ buildId }, { build: { userId } }]
    : [{ buildId }];

  const source = await prisma.asset.findFirst({
    where: {
      id: sourceAssetId,
      url: { not: null },
      hiddenAt: null,
      OR: allowedSourceWhere,
    },
    select: {
      id: true,
      buildId: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      uploadedAt: true,
      artworkData: true,
      artworkSha256: true,
      status: true,
      url: true,
    },
  });

  if (!source?.url || !source.artworkData) return null;

  if (source.buildId === buildId) {
    return {
      id: source.id,
      buildId: source.buildId,
      fileName: source.fileName,
      url: source.url,
      artworkSha256: source.artworkSha256,
    };
  }

  // Selecting the same image from another project twice (or a replayed call) must not copy up to 10 MB again each time: if this build
  // already holds that image, hand that one back.
  const sha = source.artworkSha256 ?? hashArtworkData(source.artworkData);
  const already = await prisma.asset.findFirst({
    where: { buildId, hiddenAt: null, artworkSha256: sha, url: { not: null }, cropSourceAssetId: null },
    select: { id: true, buildId: true, fileName: true, url: true, artworkSha256: true },
  });
  if (already) return already;

  const copiedId = randomUUID();
  const copied = await prisma.asset.create({
    data: {
      id: copiedId,
      buildId,
      fileName: source.fileName,
      mimeType: source.mimeType,
      sizeBytes: source.sizeBytes,
      uploadedAt: source.uploadedAt,
      artworkData: source.artworkData,
      artworkSha256: sha,
      storageKey: null,
      status: source.status,
      url: `/api/assets/${copiedId}/file`,
    },
    select: { id: true, buildId: true, fileName: true, url: true, artworkSha256: true },
  });

  revalidatePath(`/studio/projects/${buildId}/assets`);
  revalidatePath(`/studio/projects/${buildId}/designs`);

  return copied;
}

// Removes an upload from the customer's "Your uploads" (the × on each
// tile in the Build Your T-Shirt popup). Same ownership rule as
// actionAttachExistingAsset: uploads on this build, or on any build the
// signed-in user owns.
//
// An upload can be referenced by a placed order (OrderItem.assetId) or a
// saved design (DesignPlacement.assetId) -- deleting it there would strip
// the artwork from something that still has to be printed. So:
//   - unreferenced -> the row (and its bytes) is deleted outright;
//   - referenced   -> it is only hidden (hiddenAt), kept for fulfilment.
// Either way any of the user's drafts that had it selected are cleared.
export async function actionRemoveAsset(buildId: string, assetId: string) {
  const userId = await getUserId();
  await assertBuildAccess(userId, buildId);

  const ownedBuildsWhere = userId ? [{ buildId }, { build: { userId } }] : [{ buildId }];

  const target = await prisma.asset.findFirst({
    where: { id: assetId, hiddenAt: null, OR: ownedBuildsWhere },
    select: { id: true, artworkSha256: true },
  });
  if (!target) return { ok: false as const, error: "Upload not found." };

  // "Your uploads" shows one tile per image (deduped by content hash), but
  // picking an image from another project copies it (actionAttachExisting
  // Asset), so the same image can have several rows. Remove them all, or a
  // remaining copy would reappear after a reload.
  const copies = await prisma.asset.findMany({
    where: {
      hiddenAt: null,
      OR: ownedBuildsWhere,
      ...(target.artworkSha256 ? { artworkSha256: target.artworkSha256 } : { id: target.id }),
    },
    select: {
      id: true,
      _count: { select: { orderItems: true, placements: true } },
    },
  });
  // Cropped copies of any of those images go with them.
  const derived = await prisma.asset.findMany({
    where: {
      hiddenAt: null,
      OR: ownedBuildsWhere,
      cropSourceAssetId: { in: copies.map((copy) => copy.id) },
      id: { notIn: copies.map((copy) => copy.id) },
    },
    select: { id: true, _count: { select: { orderItems: true, placements: true } } },
  });
  copies.push(...derived);
  const ids = copies.map((copy) => copy.id);
  const keep = copies.filter((c) => c._count.orderItems > 0 || c._count.placements > 0).map((c) => c.id);
  const drop = ids.filter((id) => !keep.includes(id));

  await prisma.$transaction(async (tx) => {
    await tx.buildDraft.updateMany({
      where: {
        primaryAssetId: { in: ids },
        build: userId ? { OR: [{ id: buildId }, { userId }] } : { id: buildId },
      },
      data: { primaryAssetId: null },
    });
    if (keep.length) {
      await tx.asset.updateMany({ where: { id: { in: keep } }, data: { hiddenAt: new Date() } });
    }
    if (drop.length) {
      await tx.asset.deleteMany({ where: { id: { in: drop } } });
    }
  });

  revalidatePath(`/studio/projects/${buildId}/assets`);
  return { ok: true as const };
}
