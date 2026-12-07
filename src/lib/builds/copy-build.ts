// Copies a design project (draft + its uploaded artwork) into a new project owned by `userId`.
// Used after "Add to bag" (Fix List 5.1): the bagged project is left untouched and the customer keeps designing on the
// copy, so the next design can never overwrite an item already in the bag. Mockups are not copied: they belong to the
// source project and the Studio regenerates previews for the copy on its own.
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "src/lib/prisma";
import { normalizeArtworkLayers } from "src/studio/artwork-layers";

export async function copyBuildForUser(sourceBuildId: string, userId: string): Promise<string | null> {
  const source = await prisma.build.findUnique({
    where: { id: sourceBuildId },
    select: {
      name: true,
      draft: {
        select: {
          product: true, color: true, fabric: true, quantity: true, customNotes: true,
          primaryAssetId: true, artworkPlacement: true, artworkLayers: true,
        },
      },
      assets: {
        where: { artworkData: { not: null } },
        select: {
          id: true, fileName: true, mimeType: true, sizeBytes: true, uploadedAt: true, artworkData: true,
          artworkSha256: true, status: true, cropSourceAssetId: true, cropMeta: true,
        },
      },
    },
  });
  const draft = source?.draft;
  if (!source || !draft) return null;

  const idMap = new Map<string, string>();
  for (const asset of source.assets) idMap.set(asset.id, randomUUID());
  const remap = (id: string | null | undefined) => (id && idMap.has(id) ? idMap.get(id)! : null);
  const layers = normalizeArtworkLayers(draft.artworkLayers)
    .filter((layer) => idMap.has(layer.assetId))
    .map((layer) => ({ ...layer, assetId: idMap.get(layer.assetId)! }));

  return prisma.$transaction(async (tx) => {
    const build = await tx.build.create({
      data: { userId, name: source.name ?? "Untitled", status: "ACTIVE" },
      select: { id: true },
    });
    // Originals first so a cropped copy can point at its new original.
    const ordered = [...source.assets].sort((a, b) => Number(Boolean(a.cropSourceAssetId)) - Number(Boolean(b.cropSourceAssetId)));
    for (const asset of ordered) {
      const newId = idMap.get(asset.id)!;
      const cropSource = remap(asset.cropSourceAssetId);
      await tx.asset.create({
        data: {
          id: newId,
          buildId: build.id,
          fileName: asset.fileName,
          mimeType: asset.mimeType,
          sizeBytes: asset.sizeBytes,
          uploadedAt: asset.uploadedAt,
          artworkData: asset.artworkData,
          artworkSha256: asset.artworkSha256,
          storageKey: null,
          status: asset.status,
          url: `/api/assets/${newId}/file`,
          ...(cropSource ? { cropSourceAssetId: cropSource, cropMeta: asset.cropMeta ?? undefined } : {}),
        },
      });
    }
    await tx.buildDraft.create({
      data: {
        buildId: build.id,
        product: draft.product,
        color: draft.color,
        fabric: draft.fabric,
        quantity: draft.quantity,
        customNotes: draft.customNotes,
        primaryAssetId: remap(draft.primaryAssetId),
        artworkPlacement: (draft.artworkPlacement ?? undefined) as Prisma.InputJsonValue | undefined,
        artworkLayers: layers.length ? (layers as unknown as Prisma.InputJsonValue) : undefined,
      },
    });
    return build.id;
  });
}
