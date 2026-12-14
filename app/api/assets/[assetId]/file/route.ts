import { NextResponse } from "next/server";
import { getUserId } from "src/studio/authz";
import { isStaffSession } from "src/lib/admin/auth";
import { prisma } from "src/lib/prisma";
import { canAccessBuild } from "src/studio/permissions";
import { getArtwork } from "src/lib/storage";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    select: {
      fileName: true,
      mimeType: true,
      build: { select: { id: true, userId: true } },
    },
  });

  if (!asset) {
    return NextResponse.json({ error: "Asset not found." }, { status: 404 });
  }

  // The caller comes from the database (a blocked user is signed out), not from the session token.
  const userId = await getUserId();
  const allowed = (userId ? await isStaffSession() : false) || (await canAccessBuild(userId, asset.build));
  if (!allowed) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const download = new URL(req.url).searchParams.get("download") === "1";
  const file = await getArtwork(assetId);
  if (!file) {
    return NextResponse.json({ error: "Asset file missing." }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": asset.mimeType ?? "application/octet-stream",
      "Content-Length": String(file.byteLength),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${asset.fileName.replace(/["\\]|[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(asset.fileName.toWellFormed())}`,
      // An asset id always serves the same file (a crop or re-upload is a new asset), so reopening need not download it again.
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; script-src 'none'; object-src 'none'; base-uri 'none'",
    },
  });
}
