"use client";

import { optimizedPhoto } from "src/lib/optimized-image";
import { useMemo, useRef, useState, useEffect } from "react";
import type { GarmentColor, ProductType } from "@prisma/client";
// Both modules have zero server-only imports (no node:fs, no sharp) --
// safe to import directly from a client component. This is the canonical
// placement geometry, the same one the server compositor uses (see
// src/studio/render/placement-config.ts) -- do not add a local
// placement-coordinate table here.
import {
  getPlacementBox,
  getPlacementFrameAspect,
  getPlacementSide,
  getTemplateAspectRatio,
} from "src/studio/render/placement-config";
import { cssSurfaceStyle, getPrintSurface } from "src/studio/render/print-surface";
import { getPlacementStyle } from "src/studio/render/placement-css";
import { previewArtworkBlend } from "src/studio/render/preview-blend";
import { artworkOffsetPx, clampArtworkRotation } from "src/studio/render/transform";
import { useContainerWidth } from "src/studio/ui/useContainerSize";
import { useImageAspectRatio } from "src/studio/ui/useImageAspectRatio";
import { useTrimmedArtworkUrl } from "src/studio/ui/useTrimmedArtworkUrl";

type PreviewSide = "front" | "back";

type PlacementKey =
  | "LEFT_CHEST"
  | "RIGHT_CHEST"
  | "RIGHT_SLEEVE"
  | "LEFT_SLEEVE"
  | "CENTER_FRONT"
  | "FULL_FRONT"
  | "CENTER_BACK"
  | "FULL_BACK";

// One artwork on the model: same { placement, x, y, scale, rotation } as a
// design layer (src/studio/artwork-layers.ts), plus its image URL.
export type PreviewArtwork = {
  placement: PlacementKey;
  url: string;
  x: number;
  y: number;
  scale: number;
  rotation?: number;
};

export type PreviewSideMockup = { url: string | null; isStale: boolean };

type TryOn3DPreviewProps = {
  product: ProductType | null;
  color: GarmentColor | null;
  // Every artwork in the design (front and back); each side shows its own.
  artworks: PreviewArtwork[];
  // The placement being edited -- the preview turns to its side.
  activePlacement?: PlacementKey;
  // The generated mockup for each side (shown instead of the live overlays
  // while it is fresh).
  mockups: Record<PreviewSide, PreviewSideMockup>;
  // Sides whose mockup is being made right now: covered by a loading message rather than showing a picture that
  // isn't the final one (Fix List 3.4: "slow is OK, wrong is not").
  generatingSides?: PreviewSide[];
};

// هنا دي صور الموديلز الأصلية بتاعتك بدون أي تغيير
function getFrontModelImage(product: ProductType | null, color: GarmentColor | null): string {
  if (product === "OVERSIZED") {
    return color === "BLACK" ? optimizedPhoto("/images/Oversized Black.png") : optimizedPhoto("/images/Oversized White.png");
  }
  return color === "BLACK" ? optimizedPhoto("/images/TGFM Black.png") : optimizedPhoto("/images/TGFM White.png");
}

function getBackModelImage(product: ProductType | null, color: GarmentColor | null): string {
  if (product === "OVERSIZED") {
    return color === "BLACK" ? optimizedPhoto("/images/Oversized Black Back.png") : optimizedPhoto("/images/Oversized White Back.png");
  }
  return color === "BLACK" ? optimizedPhoto("/images/TGFM Black Back.png") : optimizedPhoto("/images/TGFM White Back.png");
}

function getPreviewLabel(product: ProductType | null, color: GarmentColor | null): string {
  const productLabel = product === "OVERSIZED" ? "Oversized" : product === "CUSTOM" ? "Bespoke" : "Fitted";
  const colorLabel = color === "BLACK" ? "Black" : "White";
  return `${productLabel} / ${colorLabel}`;
}

// One live artwork overlay. Its own component because the client-side
// trim (useTrimmedArtworkUrl, a hook) has to run per artwork.
function ArtworkOverlay({
  artwork,
  product,
  color,
  containerWidth,
  containerHeight,
}: {
  artwork: PreviewArtwork;
  product: ProductType | null;
  color: GarmentColor | null;
  containerWidth: number;
  containerHeight: number;
}) {
  // Same alpha-scan trim the server's trimToVisibleBounds runs, so the box
  // aspect ratio matches what sharp-renderer.ts composites.
  const trimmedUrl = useTrimmedArtworkUrl(artwork.url);

  // Canonical placement geometry (placement-config.ts via placement-css.ts).
  const style = useMemo(() => {
    const resolvedProduct: ProductType = product === "OVERSIZED" ? "OVERSIZED" : "FITTED";
    const resolvedColor: GarmentColor = color === "BLACK" ? "BLACK" : "WHITE";
    return getPlacementStyle(resolvedProduct, resolvedColor, artwork.placement);
  }, [product, color, artwork.placement]);

  // x/y are fractions of the container width (transform.ts); P3-21c: rotate
  // about the artwork's own center, matching composite.ts.
  const transform = useMemo(() => {
    const base = typeof style.transform === "string" ? style.transform : "";
    const { x: offsetX, y: offsetY } = artworkOffsetPx(artwork, containerWidth);
    const rotation = clampArtworkRotation(artwork.rotation);
    return `${base} translate(${offsetX}px, ${offsetY}px) scale(${artwork.scale}) rotate(${rotation}deg)`.trim();
  }, [style, artwork, containerWidth]);

  // A failed load (revoked blob: URL, 404, undecodable file) must never leave the browser's broken-image icon on the shirt:
  // fall back to the untrimmed source once, then hide the overlay. A new URL gets a fresh try.
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const src = trimmedUrl ?? artwork.url;
  if (failedUrls.includes(src) && (src === artwork.url || failedUrls.includes(artwork.url))) return null;
  const effectiveSrc = failedUrls.includes(src) ? artwork.url : src;

  // Angled back photos: the whole flat overlay is mapped onto the shirt's print
  // surface with the same perspective composite.ts applies (print-surface.ts).
  const surface = getPrintSurface(
    product === "OVERSIZED" ? "OVERSIZED" : "FITTED",
    color === "BLACK" ? "BLACK" : "WHITE",
    artwork.placement,
  );
  let surfaceStyle: { transformOrigin: string; transform: string } | undefined;
  if (surface && containerWidth > 0 && containerHeight > 0) {
    const box = getPlacementBox(
      product === "OVERSIZED" ? "OVERSIZED" : "FITTED",
      color === "BLACK" ? "BLACK" : "WHITE",
      artwork.placement,
    );
    const width = box.widthPct * containerWidth;
    surfaceStyle = cssSurfaceStyle(surface, {
      left: box.xPct * containerWidth,
      top: box.yPct * containerHeight,
      width,
      height: width * getPlacementFrameAspect(artwork.placement, product === "OVERSIZED" ? "OVERSIZED" : "FITTED", color === "BLACK" ? "BLACK" : "WHITE"),
    });
  }

  const image = (
    <img
      src={effectiveSrc}
      alt="Artwork overlay"
      style={{ position: "absolute", zIndex: 30, ...previewArtworkBlend(color), ...style, transform }}
      draggable={false}
      onError={() => setFailedUrls((prev) => (prev.includes(effectiveSrc) ? prev : [...prev, effectiveSrc]))}
    />
  );
  if (!surfaceStyle) return image;
  return (
    <div
      data-testid="print-surface"
      style={{ position: "absolute", inset: 0, zIndex: 30, pointerEvents: "none", ...surfaceStyle }}
    >
      {image}
    </div>
  );
}

export default function TryOn3DPreview({
  product,
  color,
  artworks,
  activePlacement,
  mockups,
  generatingSides = [],
}: TryOn3DPreviewProps) {
  const [previewSide, setPreviewSide] = useState<PreviewSide>("front");

  // ده بيخلي البريفيو الخارجي يلف تلقائي مع اختيارك من المودال
  useEffect(() => {
    if (activePlacement) {
      setPreviewSide(getPlacementSide(activePlacement));
    }
  }, [activePlacement]);

  const frontImage = useMemo(() => getFrontModelImage(product, color), [color, product]);
  const backImage = useMemo(() => getBackModelImage(product, color), [color, product]);
  // Each side shows its own generated mockup while it's fresh; otherwise the
  // plain model photo with that side's artworks overlaid live.
  const sideMockup = mockups[previewSide];
  // A generated mockup that fails to load is dropped for the model photo + live artwork, never shown broken.
  const [failedMockupUrls, setFailedMockupUrls] = useState<string[]>([]);
  const showingGeneratedMockup = Boolean(
    sideMockup?.url && !sideMockup.isStale && !failedMockupUrls.includes(sideMockup.url),
  );
  const wantedImage = showingGeneratedMockup
    ? (sideMockup.url as string)
    : previewSide === "front"
      ? frontImage
      : backImage;

  // The photo on screen only changes once the next one has fully loaded: no blank frame, no remount flicker, and a
  // slow/failed load keeps the previous photo up instead of an empty box. `loadState` drives the status label and retry.
  const [modelImage, setModelImage] = useState(wantedImage);
  // What the photo on screen actually is (its garment side, and whether it is a generated mockup that already has the print
  // baked in) -- overlays follow THIS, not what is wanted next, so the live artwork stays on the old photo until the swap.
  const [shown, setShown] = useState({ side: previewSide, isMockup: showingGeneratedMockup });
  const [loadState, setLoadState] = useState<"ready" | "loading" | "failed">("ready");
  const [retryToken, setRetryToken] = useState(0);
  useEffect(() => {
    if (wantedImage === modelImage && loadState !== "failed") {
      setShown({ side: previewSide, isMockup: showingGeneratedMockup });
      setLoadState("ready");
      return;
    }
    let cancelled = false;
    setLoadState("loading");
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      setModelImage(wantedImage);
      setShown({ side: previewSide, isMockup: showingGeneratedMockup });
      setLoadState("ready");
    };
    img.onerror = () => {
      if (cancelled) return;
      if (showingGeneratedMockup && sideMockup?.url) {
        setFailedMockupUrls((prev) => (prev.includes(sideMockup.url as string) ? prev : [...prev, sideMockup.url as string]));
        return;
      }
      setLoadState("failed");
    };
    img.src = wantedImage;
    return () => {
      cancelled = true;
    };
    // modelImage/loadState are the values this effect reconciles toward wantedImage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedImage, retryToken]);

  // getTemplateAspectRatio's { front: 1, back: 1024/1536 } table is only a
  // FALLBACK now, used before the actual image has loaded -- it went stale
  // the moment the template PNGs on disk were replaced with differently
  // shaped photos (see useImageAspectRatio's own comment). The real ratio
  // is measured from the actual loaded image's naturalWidth/naturalHeight,
  // per (product, color, side), so front and back always occupy the same
  // container footprint that matches what's ACTUALLY on screen, not a
  // guess that can silently drift out of sync with the asset files again.
  const fallbackAspectRatio = useMemo(() => getTemplateAspectRatio(previewSide), [previewSide]);
  const previewAspectRatio = useImageAspectRatio(modelImage, fallbackAspectRatio);
  // Fix List 1.1: the box keeps the FRONT photo's shape for both sides, so a narrower/taller back photo is fitted to the
  // same height instead of growing the box (which made the back model look bigger than the front one).
  const boxAspectRatio = useImageAspectRatio(frontImage, getTemplateAspectRatio("front"));
  const coverMessage =
    loadState === "loading" ? "Loading preview…" : generatingSides.includes(previewSide) ? "Creating your preview…" : null;

  // Overlays belong to the photo that is ON SCREEN: its side's artworks, unless that photo is a generated mockup (print baked in).
  const sideArtworks = useMemo(
    () => (shown.isMockup ? [] : artworks.filter((artwork) => getPlacementSide(artwork.placement) === shown.side)),
    [artworks, shown],
  );


  // artwork x/y are fractions of the preview container's own width -- track
  // the container's live rendered width to convert them to real px.
  const containerRef = useRef<HTMLDivElement | null>(null);
  useContainerWidth(containerRef);

  // The photo's own aspect ratio can be wider than the box the page leaves for it (the box is capped in width and
  // fixed in height by CSS), and the photo is then letterboxed (object-fit: contain) while the artwork
  // percentages were still laid out over the whole box: the print landed away from the garment (found 8 Nov 2026
  // with the new 1024x1536 Oversized Black photo). So the photo and its artwork share ONE stage that has exactly
  // the photo's ratio and is the largest such box that fits the content area.
  // The frame is exactly as wide as the photo needs at the frame's height (all 8 model photos share one canvas shape), so
  // the model fills the frame instead of floating in extra white at the sides.
  useEffect(() => {
    const node = containerRef.current;
    if (!node || !(boxAspectRatio > 0)) return;
    const fit = () => {
      const cs = getComputedStyle(node);
      const contentH = node.clientHeight - parseFloat(cs.paddingTop || "0") - parseFloat(cs.paddingBottom || "0");
      if (contentH > 0) node.style.setProperty("width", `${Math.round(contentH * boxAspectRatio + parseFloat(cs.paddingLeft || "0") + parseFloat(cs.paddingRight || "0"))}px`, "important");
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      node.style.removeProperty("width");
    };
  }, [boxAspectRatio]);
  const [contentBox, setContentBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const update = (rect: { width: number; height: number }) =>
      setContentBox((prev) => (prev.w === rect.width && prev.h === rect.height ? prev : { w: rect.width, h: rect.height }));
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) update(entry.contentRect);
    });
    const cs = getComputedStyle(node);
    update({
      width: node.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0"),
      height: node.clientHeight - parseFloat(cs.paddingTop || "0") - parseFloat(cs.paddingBottom || "0"),
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // The model sits a little smaller than the frame (owner request, 6 Dec 2026): ~8% breathing room, same for every photo.
  const PREVIEW_MODEL_SCALE = 0.92;
  const stageWidth =
    contentBox.w > 0 && contentBox.h > 0 ? Math.min(contentBox.w, contentBox.h * previewAspectRatio) * PREVIEW_MODEL_SCALE : 0;
  const stageHeight = stageWidth > 0 ? stageWidth / previewAspectRatio : 0;
  const containerWidth = stageWidth;

  function cnDot(active: boolean) {
    return active
      ? "studio-preview-side-dot studio-preview-side-dot-active"
      : "studio-preview-side-dot";
  }

  return (
    <section className="studio-preview-panel" aria-label="3D garment preview">
      <div className="studio-preview-chrome">
        <div>
          <div className="studio-preview-kicker">Live Model Preview</div>
          <div className="studio-preview-label">{getPreviewLabel(product, color)}</div>
        </div>
        <div className="studio-preview-status" data-testid="model-status"><span />{coverMessage ? "Loading" : loadState === "failed" ? "Unavailable" : "Ready"}</div>
      </div>

      <div
        ref={containerRef}
        className="studio-preview-inner studio-preview-inner-clean flex items-center justify-center relative w-full bg-white"
        style={{ aspectRatio: boxAspectRatio }}
      >
        
        <div
          className="studio-preview-stage"
          data-testid="preview-stage"
          style={stageWidth > 0 ? { position: "relative", flex: "none", width: stageWidth, height: stageHeight } : { position: "relative", width: "100%", height: "100%" }}
        >
        {/* دي صورتك الأصلية زي ما هي */}
        <img
          key={retryToken}
          src={modelImage}
          onError={() => setLoadState("failed")}
          alt="Model preview"
          className="w-full h-full object-contain block relative studio-model-image"
          draggable={false}
        />
        {coverMessage && loadState !== "failed" ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="model-loading"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white text-center"
            style={{ zIndex: 40 }}
          >
            <span className="studio-mockup-spinner" aria-hidden="true" />
            <div className="studio-preview-label">{coverMessage}</div>
          </div>
        ) : null}
        {loadState === "failed" ? (
          <div
            role="alert"
            data-testid="model-error"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white text-center"
            style={{ zIndex: 40 }}
          >
            <div className="studio-preview-label">This view couldn&apos;t load.</div>
            <button type="button" className="studio-mockup-retry" onClick={() => setRetryToken((t) => t + 1)}>
              Try again
            </button>
          </div>
        ) : null}

        {/* Every artwork on the visible side, at the canonical placement geometry. */}
        {stageWidth > 0 && sideArtworks.map((artwork) => (
          <ArtworkOverlay
            key={artwork.placement}
            artwork={artwork}
            product={product}
            color={color}
            containerWidth={containerWidth}
            containerHeight={stageHeight}
          />
        ))}
        </div>

        <div className="studio-preview-side-switch" aria-label="Preview side switch">
          <button type="button" onClick={() => setPreviewSide(s => s === "front" ? "back" : "front")} className="studio-preview-side-arrow">‹</button>
          <button type="button" onClick={() => setPreviewSide("front")} className={cnDot(previewSide === "front")} />
          <button type="button" onClick={() => setPreviewSide("back")} className={cnDot(previewSide === "back")} />
          <button type="button" onClick={() => setPreviewSide(s => s === "front" ? "back" : "front")} className="studio-preview-side-arrow">›</button>
        </div>
      </div>
    </section>
  );
}
