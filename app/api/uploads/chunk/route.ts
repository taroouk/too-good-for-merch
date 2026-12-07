// Receives one piece of a large artwork upload (Fix List 4.2). The bytes are kept until the upload action joins them.
import { NextResponse } from "next/server";
import { prisma } from "src/lib/prisma";
import { getUserId } from "src/studio/authz";
import { assertBuildAccess } from "src/studio/permissions";
import { clientIpFromHeaders } from "src/lib/rate-limit";
import { rateLimitByKey } from "src/lib/rate-limit-db";
import { MAX_UPLOAD_CHUNKS, UPLOAD_CHUNK_BYTES, UPLOAD_ID_PATTERN } from "src/lib/upload-chunks";

export const runtime = "nodejs";

function fail(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function POST(request: Request) {
  const uploadId = request.headers.get("x-upload-id") ?? "";
  const buildId = (request.headers.get("x-build-id") ?? "").slice(0, 128);
  const index = Number(request.headers.get("x-chunk-index"));
  const total = Number(request.headers.get("x-chunk-total"));
  if (!UPLOAD_ID_PATTERN.test(uploadId) || !buildId) return fail("Upload failed. Please try again.", 400);
  if (!Number.isInteger(total) || total < 1 || total > MAX_UPLOAD_CHUNKS) return fail("This file is too large to upload.", 413);
  if (!Number.isInteger(index) || index < 0 || index >= total) return fail("Upload failed. Please try again.", 400);

  const userId = await getUserId();
  try {
    await assertBuildAccess(userId, buildId);
  } catch {
    return fail("You can't upload to this design.", 403);
  }

  const ip = clientIpFromHeaders(request.headers);
  const limit = await rateLimitByKey("asset:chunk", userId ? `user:${userId}` : `ip:${ip}`, 600, 10 * 60 * 1000);
  if (!limit.ok) return fail("Too many uploads. Please wait a few minutes and try again.", 429);

  const data = Buffer.from(await request.arrayBuffer());
  if (data.byteLength === 0 || data.byteLength > UPLOAD_CHUNK_BYTES) return fail("Upload failed. Please try again.", 400);

  await prisma.uploadChunk.upsert({
    where: { uploadId_index: { uploadId, index } },
    create: { uploadId, buildId, index, total, data },
    update: { data, total, buildId },
  });
  // Housekeeping: drop pieces of uploads abandoned over an hour ago.
  await prisma.uploadChunk.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 60 * 60 * 1000) } } }).catch(() => undefined);

  return NextResponse.json({ ok: true });
}
