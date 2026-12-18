// file: app/studio/projects/[buildId]/builder/page.tsx
import { parseCropMeta, type CropMeta } from "src/studio/ui/modals/crop-math";
import { prisma } from "src/lib/prisma";
import { getUserId } from "src/studio/authz";
import { assertBuildAccess } from "src/studio/permissions";
import BuilderClient from "src/studio/ui/BuilderClient";
import { draftArtworkLayers } from "src/studio/artwork-layers";
import { getActiveFabricOptions, getProductCopy } from "src/lib/catalog";
import { getStoreDisplay } from "src/lib/store-display";
import { normalizeBagSize } from "src/lib/bag";
import { recoverDraftArtworkIfLost } from "src/lib/artwork/recover";
import { getDeliveryEstimate } from "src/lib/delivery-estimate-db";

export default async function BuilderPage({
  params,
  searchParams,
}: {
  params: Promise<{ buildId: string }>;
  searchParams: Promise<{ size?: string; edit?: string }>;
}) {
  const { buildId } = await params;
  // "Edit" from the bag brings the item's size back and opens the design editor.
  const query = await searchParams;
  const wantsEdit = query.edit === "1";
  let initialSize = query.size ? normalizeBagSize(query.size) : undefined;
  const userId = await getUserId();
  await assertBuildAccess(userId, buildId);
  // Every lookup below is independent of the others, so they run together: each one is a round trip to the database,
  // and run one after another they were most of the time this page took to open.
  const [bagItem, build, fabricCatalog, productCopy, storeDisplay, deliveryEstimate, wishlistRow] = await Promise.all([
    // Only a build that is really in this customer's bag is "being edited".
    wantsEdit && userId ? prisma.bagItem.findUnique({ where: { userId_buildId: { userId, buildId } }, select: { size: true } }) : Promise.resolve(null),
    // A design whose artwork reference was lost (but whose mockups survive) gets it back, before the design is read.
    recoverDraftArtworkIfLost(buildId)
      .catch(() => false)
      .then(() =>
        prisma.build.findUnique({
    where: { id: buildId },
    select: {
      id: true,
      name: true,
      draft: {
        select: {
          id: true,
          product: true,
          color: true,
          fabric: true,
          quantity: true,
          customNotes: true,
          primaryAssetId: true,
          customQuoteUsdCents: true,
          customQuoteNote: true,
          savedArtworkId: true,
          artworkPlacement: true,
          aiMockupId: true,
          aiMockupFingerprint: true,
          aiMockup: { select: { id: true, mimeType: true } },
          artworkLayers: true,
          backAiMockupId: true,
          backAiMockupFingerprint: true,
        },
      },
      designs: {
        select: {
          placements: { select: { id: true } },
        },
      },
    },
        }),
      ),
    getActiveFabricOptions(),
    getProductCopy(),
    getStoreDisplay(),
    getDeliveryEstimate(),
    userId ? prisma.wishlistItem.findUnique({ where: { userId_buildId: { userId, buildId } }, select: { id: true } }) : Promise.resolve(null),
  ]);
  const editingBagItem = Boolean(bagItem);
  if (bagItem) initialSize = normalizeBagSize(bagItem.size);

  if (!build || !build.draft) {
    return <div className="text-sm text-gray-600">Not found.</div>;
  }

  const activeAssetIds = [build.draft.primaryAssetId, ...draftArtworkLayers(build.draft).map((layer) => layer.assetId)].filter((id): id is string => Boolean(id));
  const draftLayers = draftArtworkLayers(build.draft);
  // The uploads list and the artwork on the shirt are separate lookups: fetch them together.
  const layerAssetsPromise = draftLayers.length
    ? prisma.asset.findMany({
        where: { id: { in: draftLayers.map((layer) => layer.assetId) }, buildId },
        select: { id: true, url: true, fileName: true, artworkSha256: true },
      })
    : Promise.resolve([]);
  const initialUserAssetsRaw = await prisma.asset.findMany({
    where: {
      url: { not: null },
      // Removed via the × in "Your uploads" (see actionRemoveAsset).
      hiddenAt: null,
      OR: userId ? [{ buildId }, { build: { userId } }] : [{ buildId }],
      // Cropped copies are hidden from "Your uploads"; only the ones currently
      // on the shirt are needed (so the cropper can find their original).
      AND: [{ OR: [{ cropSourceAssetId: null }, { id: { in: activeAssetIds } }] }],
    },
    orderBy: { createdAt: "desc" },
    take: 48,
    select: {
      id: true,
      buildId: true,
      url: true,
      fileName: true,
      artworkSha256: true,
      cropSourceAssetId: true,
      cropMeta: true,
    },
  });

  // One tile per image: picking an upload from another project copies it
  // into this one (actionAttachExistingAsset), so the same image can exist
  // as several rows -- dedupe by content hash, preferring this project's
  // copy, and put the artwork currently on the shirt first.
  const primaryAssetId = build.draft.primaryAssetId;
  const byImage = new Map<string, { id: string; buildId: string; url: string; fileName: string; hash: string | null; cropSourceId: string | null; crop: CropMeta | null }>();
  for (const asset of initialUserAssetsRaw) {
    if (!asset.url) continue;
    const key = asset.artworkSha256 ?? asset.id;
    const dto = { id: asset.id, buildId: asset.buildId, url: asset.url, fileName: asset.fileName, hash: asset.artworkSha256, cropSourceId: asset.cropSourceAssetId, crop: parseCropMeta(asset.cropMeta) };
    const existing = byImage.get(key);
    const better =
      !existing ||
      asset.id === primaryAssetId ||
      (existing.id !== primaryAssetId && existing.buildId !== buildId && asset.buildId === buildId);
    if (better) byImage.set(key, dto);
  }
  const deduped = [...byImage.values()];
  const primaryIndex = deduped.findIndex((asset) => asset.id === primaryAssetId);
  if (primaryIndex > 0) deduped.unshift(...deduped.splice(primaryIndex, 1));
  const initialUserAssets = deduped.slice(0, 24);

  const placementsCount = build.designs.reduce(
    (acc, d) => acc + d.placements.length,
    0
  );

  const initialAiMockupUrl =
    build.draft.aiMockupId && build.draft.aiMockup
      ? `/api/mockups/${build.draft.aiMockup.id}/file`
      : null;
  const initialAiMockupFingerprint = build.draft.aiMockupFingerprint ?? null;

  const initialSavedArtworkUrl = build.draft.savedArtworkId
    ? `/api/artworks/${build.draft.savedArtworkId}/file`
    : null;
  const initialArtworkPlacement =
    build.draft.artworkPlacement && typeof build.draft.artworkPlacement === "object"
      ? (build.draft.artworkPlacement as {
          placement?: string | null;
          x?: number;
          y?: number;
          scale?: number;
          rotation?: number;
        })
      : null;

  // Multi-artwork design (or the single legacy artwork as one layer), with
  // each layer's image URL -- looked up directly rather than from the
  // "Your uploads" list, which is capped and deduped.
  const layerAssets = await layerAssetsPromise;
  const layerAssetById = new Map(layerAssets.map((asset) => [asset.id, asset]));
  const initialLayers = draftLayers.flatMap((layer) => {
    const asset = layerAssetById.get(layer.assetId);
    return asset?.url
      ? [{ ...layer, url: asset.url, fileName: asset.fileName, hash: asset.artworkSha256 }]
      : [];
  });
  const mockupFileUrl = (id: string | null) => (id ? `/api/mockups/${id}/file` : null);

  const initialInWishlist = Boolean(wishlistRow);

  return (
    <BuilderClient
      storeDisplay={storeDisplay}
      deliveryEstimate={deliveryEstimate}
      initialSize={initialSize}
      openDesignerOnLoad={editingBagItem}
      editingBagItem={editingBagItem}
      fabricCatalog={fabricCatalog}
      productCopy={productCopy}
      buildId={build.id}
      draftId={build.draft.id}
      buildName={build.name ?? "Untitled"}
      draft={build.draft}
      placementsCount={placementsCount}
      initialUserAssets={initialUserAssets}
      initialAiMockupUrl={initialAiMockupUrl ?? null}
      initialAiMockupFingerprint={initialAiMockupFingerprint}
      initialCustomQuoteUsdCents={build.draft.customQuoteUsdCents ?? null}
      initialCustomQuoteNote={build.draft.customQuoteNote ?? null}
      initialSavedArtworkUrl={initialSavedArtworkUrl}
      initialArtworkPlacement={initialArtworkPlacement}
      initialInWishlist={initialInWishlist}
      initialLayers={initialLayers}
      initialBackAiMockupUrl={mockupFileUrl(build.draft.backAiMockupId)}
      initialBackAiMockupFingerprint={build.draft.backAiMockupFingerprint ?? null}
    />
  );
}
