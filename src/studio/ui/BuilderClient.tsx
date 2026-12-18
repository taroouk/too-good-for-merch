"use client";

import { alertDialog, confirmDialog } from "src/components/ui/dialog";
import { SIGNUP_SIGNIN_FAILED_MESSAGE } from "src/lib/auth/register-response";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type {
  ChangeEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { signIn, useSession } from "next-auth/react";
import { paidPreviewFor, usesGeminiPrint } from "src/lib/mockups/preview-base";
import { useRouter } from "next/navigation";
import type { FabricOption, FabricType, ProductCopy } from "src/lib/catalog-shared";
import { DEFAULT_FABRICS } from "src/lib/catalog-shared";
import type {
  BuildDraft,
  GarmentColor,
  ProductType,
} from "@prisma/client";

import { actionUpdateDraft, actionSaveArtworkLayers, actionSwitchProduct } from "src/actions/build-actions";
import { actionSaveArtwork } from "src/actions/artwork-actions";
import { actionAddToWishlist } from "src/actions/wishlist-actions";
import { actionContinueAfterBag, actionAddToBag } from "src/actions/bag-actions";
import {
  actionAttachExistingAsset,
  actionRemoveAsset,
  actionCreateAssetForBuilder,
} from "src/actions/asset-actions";
import {
  MAX_ARTWORK_LAYERS,
  layersForSide,
  sideFingerprint,
  sidesWithLayers,
  type ArtworkLayer,
} from "src/studio/artwork-layers";
import { getPlacementBox, getPlacementFrameAspect, getPlacementSide } from "src/studio/render/placement-config";
import useOverlapWarning from "src/studio/ui/useOverlapWarning";
import { getEditorPlacementBox } from "src/studio/render/editor-surface";
import { WHATSAPP_CONFIGURED, WHATSAPP_PHONE, WHATSAPP_URL } from "src/lib/whatsapp";
// transform.ts and placement-css.ts have zero server-only imports (no
// node:fs, no sharp) -- safe to import directly from a client component.
// Do not import from the src/studio/render barrel (index.ts) here, since
// it also re-exports server-only modules (templates.ts uses
// node:fs/promises).
import {
  artworkOffsetPx,
  BASELINE_RENDER_DPI,
  clampArtworkRotation,
  getDragBounds,
  getEffectiveScaleBounds,
} from "src/studio/render/transform";
import { getBespokeShirtImage } from "src/studio/render/bespoke-shirt-image";
// The Bespoke popup designs on a FLAT tee, while everything outside it
// (the Live Model Preview and the Gemini mockup) render
// onto the photographed-model templates. The stored transform stays in
// template space; these convert it to/from the flat tee's own canvas for
// display and for drag input only. See src/studio/render/editor-surface.ts.
import {
  getEditorPlacementStyle,
  toEditorOffset,
  toTemplateOffset,
} from "src/studio/render/editor-surface";
import { useMeasuredRefCallback } from "src/studio/ui/useContainerSize";
import { scanAboveThresholdBBox } from "src/studio/render/alpha-trim";
import { classifyArtwork, type ArtworkKind } from "src/studio/artwork-kind";
import { useTrimmedArtworkUrl } from "src/studio/ui/useTrimmedArtworkUrl";
import { upsertPlacementsInNotes, type PlacementKey } from "src/pricing/placements";
import CheckoutButton from "src/studio/ui/components/CheckoutButton";
import ColorSelector from "src/studio/ui/components/ColorSelector";
import FabricSelector from "src/studio/ui/components/FabricSelector";
import PriceCard from "src/studio/ui/components/PriceCard";
import type { DeliveryEstimate } from "src/lib/delivery-estimate";
import ProductSelector from "src/studio/ui/components/ProductSelector";
import QuantitySelector from "src/studio/ui/components/QuantitySelector";
import { USD_DISPLAY, formatDisplayPrice, type StoreDisplay } from "src/pricing/display";
import ArtworkModal from "src/studio/ui/modals/ArtworkModal";
import AuthModal from "src/studio/ui/modals/AuthModal";
import BespokeModal from "src/studio/ui/modals/BespokeModal";
import type { CropResult } from "src/studio/ui/modals/ArtworkCropper";
import { parseCropMeta, type CropMeta } from "src/studio/ui/modals/crop-math";
import { CHUNKED_UPLOAD_THRESHOLD, UPLOAD_CHUNK_BYTES } from "src/lib/upload-chunks";
import SizeGuideModal, { SIZE_GUIDE_MODEL_NOTE } from "src/studio/ui/modals/SizeGuideModal";
import TryOn3DPreview from "src/studio/ui/TryOn3DPreview";

type PriceResult =
  | { mode: "standard"; unit: number; total: number; currency: "USD" | "EGP" }
  | {
      mode: "custom" | "bulk";
      unit: null;
      total: null;
      currency: "USD" | "EGP";
      message: string;
    };

type DraftDTO = Pick<
  BuildDraft,
  "product" | "color" | "fabric" | "quantity" | "customNotes" | "primaryAssetId"
>;

type UserAssetDTO = {
  id: string;
  buildId?: string | null;
  url: string;
  fileName: string;
  // Content hash (Asset.artworkSha256): the same image can exist as several
  // rows (picking an upload from another project copies it), so "Your
  // uploads" dedupes on this rather than on id.
  hash?: string | null;
  // Cropped copy: the untouched upload it came from + the crop used.
  cropSourceId?: string | null;
  crop?: CropMeta | null;
};

// Moves `asset` to the front of "Your uploads" and drops every other entry
// for the same image (same id, same content hash, or an explicit `alsoDrop`
// id such as the source row an attach just copied from).
function withAssetFirst(list: UserAssetDTO[], asset: UserAssetDTO, alsoDrop?: string): UserAssetDTO[] {
  return [
    asset,
    ...list.filter(
      (item) =>
        item.id !== asset.id &&
        item.id !== alsoDrop &&
        !(asset.hash && item.hash === asset.hash),
    ),
  ];
}

type CreatedAssetDTO = Awaited<ReturnType<typeof actionCreateAssetForBuilder>>;
// What a refused upload hands back (see actionCreateAssetForBuilder): the reason, written for the customer.
function isRejectedUpload(value: CreatedAssetDTO): value is { ok: false; error: string } {
  return Boolean(value) && typeof value === "object" && "ok" in (value as object) && (value as { ok?: unknown }).ok === false;
}

// One artwork in the design, with what the editor needs to draw it.
type EditorLayer = ArtworkLayer & { url: string; fileName?: string; hash?: string | null };

type BuilderClientProps = {
  // The store's delivery estimate from Admin → Settings, shown under the price.
  deliveryEstimate?: DeliveryEstimate | null;
  // Coming back from the bag: the size chosen there, and whether to open the
  // design popup straight away.
  initialSize?: SizeOption;
  openDesignerOnLoad?: boolean;
  // Opened from the bag's Edit: everything is editable, and the main button
  // updates that bag item and returns to the bag.
  editingBagItem?: boolean;
  // Currency customers see prices in (admin setting); USD when unset.
  storeDisplay?: StoreDisplay;
  // Admin-managed catalog (see src/lib/catalog.ts). Optional so the builder
  // still renders with the built-in defaults if a caller omits them.
  fabricCatalog?: FabricOption[];
  productCopy?: Record<"FITTED" | "OVERSIZED", ProductCopy>;
  buildId: string;
  buildName: string;
  draftId: string;
  draft: DraftDTO;
  placementsCount: number;
  initialUserAssets?: UserAssetDTO[];
  initialAiMockupUrl?: string | null;
  initialAiMockupFingerprint?: string | null;
  // Admin-set Bespoke/Custom quote (src/actions/admin-bespoke-actions.ts).
  // When set, a product==="CUSTOM" build switches from "Request a Quote"
  // (no-payment intake) to the normal Paymob checkout -- see canCheckout /
  // priceText below. Cleared server-side the moment the draft materially
  // changes (src/actions/build-actions.ts's actionUpdateDraft), so a page
  // refresh always reflects whether it's still valid.
  initialCustomQuoteUsdCents?: number | null;
  initialCustomQuoteNote?: string | null;
  // Canonical persisted artwork the user explicitly SAVEd (Artwork model,
  // src/actions/artwork-actions.ts). URL points at /api/artworks/<id>/file.
  // Survives refresh independent of the Build-scoped aiMockup row.
  initialSavedArtworkUrl?: string | null;
  // Persisted canvas transform { placement, x, y, scale, rotation } from
  // BuildDraft.artworkPlacement -- so the canvas position survives a
  // refresh, not just the image.
  initialArtworkPlacement?: {
    placement?: string | null;
    x?: number;
    y?: number;
    scale?: number;
    rotation?: number;
  } | null;
  // Whether this build is already in the signed-in user's wishlist.
  initialInWishlist?: boolean;
  // Multi-artwork design (src/studio/artwork-layers.ts) and the back-side
  // mockups (front ones are initialAiMockup*).
  initialLayers?: EditorLayer[];
  initialBackAiMockupUrl?: string | null;
  initialBackAiMockupFingerprint?: string | null;
};

type SizeOption = "S" | "M" | "L" | "XL";
type AuthMode = "login" | "signup";
type ArtworkTransform = {
  x: number;
  y: number;
  scale: number;
  // P3-21c: rotation is fully supported server-side (persisted by
  // src/lib/artwork/save.ts, compared by src/lib/orders/reuse.ts, applied by
  // src/studio/render/composite.ts, hashed into the mockup fingerprint). The
  // client used to hardcode 0 on save, which silently destroyed any persisted
  // rotation on the next save and made the fingerprint disagree with the
  // stored placement. It is carried through here even though there is no
  // rotation control in the UI yet.
  rotation: number;
};

// Inline SVG (vector) palette icon. Was previously a 13x13 raster PNG data
// URI that looked blurry once scaled up inside the ~40px colour swatch,
// especially on high-DPI desktop displays. An SVG stays crisp at any size.
const CUSTOM_COLOUR_ICON =
  "data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23111111%22%20stroke-width%3D%221.7%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M12%203.5c-4.7%200-8.5%203.4-8.5%207.9%200%203.6%202.9%206.1%206.2%206.1%201.1%200%201.9-.9%201.9-1.9%200-.5-.2-.9-.2-1.4%200-.9.7-1.6%201.6-1.6h1.8c2.7%200%204.9-2.1%204.9-4.8%200-4.3-3.5-7.8-7.9-7.8Z%22%2F%3E%3Ccircle%20cx%3D%227.6%22%20cy%3D%2210.6%22%20r%3D%221.05%22%2F%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%228%22%20r%3D%221.05%22%2F%3E%3Ccircle%20cx%3D%2216.2%22%20cy%3D%2210.9%22%20r%3D%221.05%22%2F%3E%3C%2Fsvg%3E";
const DEFAULT_ARTWORK_TRANSFORM: ArtworkTransform = { x: 0, y: 0, scale: 1, rotation: 0 };
const MAX_ARTWORK_BYTES = 90 * 1024 * 1024;
// A pricing-quote failure is either the rate limit (429) or a transient
// server error (5xx/network) -- both are worth exactly one retry, not an
// unbounded loop. Kept small and bounded per the reliability fix for the
// Checkout button: see the pricing-quote effect below.
const PRICE_QUOTE_MAX_ATTEMPTS = 2;
const PRICE_QUOTE_RETRY_DELAY_MS = 1200;
const ALLOWED_ARTWORK_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "image/jpg",
  "image/pjpeg",
  "image/pjp",
]);

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

const PREVIEW_FAILED_MESSAGE = "We couldn't create your preview. Please try again.";
// A preview request that has not answered by then is abandoned (the route's own limit is 60s), so "Creating your preview" can
// never stay on screen indefinitely.
const PREVIEW_REQUEST_TIMEOUT_MS = 75_000;
const SIGN_IN_FOR_PREVIEW_MESSAGE = "Sign in to generate your preview.";

function clampQty(qty: number) {
  if (!Number.isFinite(qty)) return 1;
  return Math.max(1, Math.min(9999, Math.floor(qty)));
}

// bounds comes from transform.ts's getEffectiveScaleBounds(product, color,
// placement) at every call site below -- never a hardcoded [0.4, 2.4]
// here. That function already IS the server's own per-placement ceiling
// (resolvePlacement calls it too), so the client can never offer a scale
// the server would silently reduce.
function clampArtworkScale(scale: number, bounds: { min: number; max: number }) {
  if (!Number.isFinite(scale)) return Math.max(bounds.min, Math.min(bounds.max, 1));
  return Math.max(bounds.min, Math.min(bounds.max, scale));
}

// Keeps dragged artwork inside the visible shirt canvas -- see
// getDragBounds's own comment in transform.ts for why this is an
// approximation (square artwork assumption) rather than exact garment-
// silhouette geometry.
function clampArtworkPosition(
  x: number,
  y: number,
  bounds: { x: { min: number; max: number }; y: { min: number; max: number } },
) {
  return {
    x: Number.isFinite(x) ? Math.max(bounds.x.min, Math.min(bounds.x.max, x)) : 0,
    y: Number.isFinite(y) ? Math.max(bounds.y.min, Math.min(bounds.y.max, y)) : 0,
  };
}

// Bespoke ("CUSTOM") has no product/colour of its own yet -- that's the
// whole point of it being a tailored request. The AI mockup route
// only knows the FITTED/OVERSIZED templates in BLACK/WHITE (their own
// PRODUCTS/COLORS enums reject anything else), so a Bespoke mockup needs
// *some* concrete template to render onto. Reuses the exact same fallback
// getBespokeShirtImage above already uses for the on-screen canvas preview
// (anything not literally "OVERSIZED"/"BLACK" renders as FITTED/WHITE), so
// the generated mockup always matches what the user has already been
// looking at on the canvas -- never a silent, different guess.
function resolveMockupProduct(product: ProductType | null): "FITTED" | "OVERSIZED" {
  return product === "OVERSIZED" ? "OVERSIZED" : "FITTED";
}

function resolveMockupColor(color: GarmentColor | null): "BLACK" | "WHITE" {
  return color === "BLACK" ? "BLACK" : "WHITE";
}

// Feedback 3.3: a failed upload always gets a clear, friendly sentence. The server's own sentences (too large,
// rate limit, ...) are kept; an empty/masked/technical message, or "content does not match its file type" (a corrupt
// or renamed file), becomes the standard "couldn't be uploaded" text instead of showing nothing.
const UPLOAD_FAILED_MESSAGE = "Upload failed. Please try again.";
type UploadOptions = { keepTransform?: boolean; crop?: { sourceId: string; meta: CropMeta }; stage?: boolean };

// Small files go in the form as before. A larger one is sent first in ~3 MB pieces to /api/uploads/chunk (a hosted
// function refuses request bodies over ~4.5 MB, which is what broke the 4.9 MB PNG in Fix List 4.2); the form then only
// names the upload, and the server joins the pieces.
async function sendArtworkFile(buildId: string, file: File, fd: FormData): Promise<void> {
  if (file.size <= CHUNKED_UPLOAD_THRESHOLD) {
    fd.set("file", file);
    return;
  }
  const uploadId = crypto.randomUUID();
  const total = Math.ceil(file.size / UPLOAD_CHUNK_BYTES);
  for (let index = 0; index < total; index++) {
    const body = file.slice(index * UPLOAD_CHUNK_BYTES, (index + 1) * UPLOAD_CHUNK_BYTES);
    let res: Response | null = null;
    for (let attempt = 0; attempt < 3 && !res?.ok; attempt++) {
      try {
        res = await fetch("/api/uploads/chunk", {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "x-upload-id": uploadId,
            "x-build-id": buildId,
            "x-chunk-index": String(index),
            "x-chunk-total": String(total),
          },
          body,
        });
      } catch {
        res = null;
      }
      if (res && !res.ok && res.status < 500 && res.status !== 429) break;
    }
    if (!res) throw new Error("Upload failed: check your internet connection and try again.");
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(data?.error ?? UPLOAD_FAILED_MESSAGE);
    }
  }
  fd.set("chunkUploadId", uploadId);
}

function uploadFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : "";
  if (!message) return UPLOAD_FAILED_MESSAGE;
  if (/failed to fetch|network|load failed/i.test(message)) return "Upload failed: check your internet connection and try again.";
  if (/does not match its file type/i.test(message)) return "Upload failed: this file isn't a valid image.";
  if (/body exceeded|payload too large|413/i.test(message)) return "Upload failed: the file didn't reach us. Please try again.";
  if (/server components render|digest|unexpected response|minified react error/i.test(message)) {
    return UPLOAD_FAILED_MESSAGE;
  }
  return message;
}

export default function BuilderClient({
  fabricCatalog,
  productCopy,
  buildId,
  draftId,
  draft,
  placementsCount,
  storeDisplay = USD_DISPLAY,
  deliveryEstimate = null,
  initialSize,
  openDesignerOnLoad = false,
  editingBagItem = false,
  initialUserAssets = [],
  initialAiMockupUrl = null,
  initialAiMockupFingerprint = null,
  initialCustomQuoteUsdCents = null,
  initialCustomQuoteNote = null,
  initialSavedArtworkUrl = null,
  initialArtworkPlacement = null,
  initialInWishlist = false,
  initialLayers = [],
  initialBackAiMockupUrl = null,
  initialBackAiMockupFingerprint = null,
}: BuilderClientProps) {
  const router = useRouter();
  const { status } = useSession();
  const [mounted, setMounted] = useState(false);
  const [isPending, startTransition] = useTransition();

  const [state, setState] = useState<DraftDTO>({
    ...draft,
    // The active layer's artwork (see otherLayers below); falls back to the
    // legacy single artwork for drafts saved before layers existed.
    primaryAssetId:
      initialLayers.find(
        (layer) =>
          layer.placement ===
          (typeof initialArtworkPlacement?.placement === "string" ? initialArtworkPlacement.placement : null),
      )?.assetId ??
      initialLayers[0]?.assetId ??
      draft.primaryAssetId,
    product: draft.product ?? ("FITTED" as ProductType),
    color: draft.color ?? ("WHITE" as GarmentColor),
    fabric: draft.fabric ?? ("ESSENTIALS_170" as FabricType),
    quantity: draft.quantity ?? 1,
  });

  // Multi-artwork: up to MAX_ARTWORK_LAYERS artworks, one per placement.
  // The one being edited (the "active" layer) lives in the same single-
  // artwork state the editor always used -- activePlacement, artworkUrl,
  // artworkTransform, state.primaryAssetId -- so dragging/zooming/uploading
  // are unchanged; every other artwork waits in otherLayers. Switching
  // placement swaps the active layer in and out (switchPlacement).
  const savedPlacementKey =
    typeof initialArtworkPlacement?.placement === "string" && initialArtworkPlacement.placement
      ? (initialArtworkPlacement.placement as PlacementKey)
      : null;
  const initialActiveLayer =
    initialLayers.find((layer) => layer.placement === savedPlacementKey) ?? initialLayers[0] ?? null;
  const initialActivePlacement: PlacementKey =
    initialActiveLayer?.placement ?? savedPlacementKey ?? "CENTER_FRONT";
  const [otherLayers, setOtherLayers] = useState<EditorLayer[]>(() =>
    initialLayers.filter((layer) => layer !== initialActiveLayer),
  );
  const [activePlacement, setActivePlacement] = useState<PlacementKey>(initialActivePlacement);
  const [userAssets, setUserAssets] = useState<UserAssetDTO[]>(initialUserAssets);
  const [removingAssetId, setRemovingAssetId] = useState<string | null>(null);
  const [, setUploadName] = useState("");
  const [artworkUrl, setArtworkUrl] = useState<string | null>(initialActiveLayer?.url ?? null);
  const [artworkTransform, setArtworkTransform] = useState<ArtworkTransform>(() => {
    const p = initialActiveLayer ?? initialArtworkPlacement;
    if (!p) return DEFAULT_ARTWORK_TRANSFORM;
    const bounds = getEffectiveScaleBounds(state.product ?? "FITTED", state.color ?? "WHITE", activePlacement);
    return {
      x: typeof p.x === "number" && Number.isFinite(p.x) ? p.x : 0,
      y: typeof p.y === "number" && Number.isFinite(p.y) ? p.y : 0,
      scale: clampArtworkScale(typeof p.scale === "number" ? p.scale : 1, bounds),
      rotation: clampArtworkRotation(p.rotation),
    };
  });
  // Canonical saved-artwork URL (Artwork model). Set on "Save T-Shirt" and
  // seeded from the persisted value on load so a refresh/re-open shows the
  // exact saved image without regenerating anything.
  const [savePending, setSavePending] = useState(false);
  const [inWishlist, setInWishlist] = useState(initialInWishlist);
  const [wishlistPending, setWishlistPending] = useState(false);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const [bagPending, setBagPending] = useState(false);
  const [bagNotice, setBagNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // Fix List 1.5: a clear "Added" confirmation -- the button reads "✓ Added" for 2 s and a toast sits top-right for 4 s.
  const [justAdded, setJustAdded] = useState(false);
  // Arrived here right after "Add to bag" (the Studio moved to a fresh copy): show the confirmation on this page.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("added") !== "1") return;
    url.searchParams.delete("added");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    setBagNotice({ ok: true, text: "Added to bag" });
  }, []);
  // Fix List 4.1/4.3: a failed upload is reported right under the Upload button, with the chosen picture kept on screen
  // and a Try again that re-sends the same file.
  const [uploadFailure, setUploadFailure] = useState<{ message: string; previewUrl: string; file: File; options: UploadOptions } | null>(null);
  useEffect(() => {
    if (!bagNotice?.ok) return;
    setJustAdded(true);
    const buttonTimer = window.setTimeout(() => setJustAdded(false), 2000);
    const toastTimer = window.setTimeout(() => setBagNotice((n) => (n?.ok ? null : n)), 4000);
    return () => {
      window.clearTimeout(buttonTimer);
      window.clearTimeout(toastTimer);
    };
  }, [bagNotice]);
  // aiMockupUrl/aiMockupFingerprint hold the Gemini result (POST
  // /api/mockups/nanobanana, persisted as Mockup(kind="AI")). Gemini is the
  // only way a mockup is made: there is no other generator and no fallback.
  // Falls back to the canonical saved-artwork URL so the preview still
  // shows the exact saved image if the Build-scoped aiMockup row is ever
  // pruned. The AI generator overwrites this with a fresh Gemini result.
  const [aiMockupUrl, setAiMockupUrl] = useState<string | null>(
    initialAiMockupUrl ?? initialSavedArtworkUrl ?? null,
  );
  const [aiMockupFingerprint, setAiMockupFingerprint] = useState<string | null>(
    initialAiMockupFingerprint ?? null,
  );
  // Back-of-garment mockups (the states above are the front).
  const [backAiMockupUrl, setBackAiMockupUrl] = useState<string | null>(initialBackAiMockupUrl);
  const [backAiMockupFingerprint, setBackAiMockupFingerprint] = useState<string | null>(
    initialBackAiMockupFingerprint,
  );
  const [mockupPending, setMockupPending] = useState(false);
  // Latest preview request per garment side -- see generateSideMockups.
  const mockupRequestIdRef = useRef<{ front: number; back: number }>({ front: 0, back: 0 });
  const [mockupError, setMockupError] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  // True while the sign-in dialog is open because the server refused a session the browser still holds.
  const refusedSessionRef = useRef(false);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authPending, setAuthPending] = useState(false);
  const [showCustomPopup, setShowCustomPopup] = useState(false);
  const [showBespokeModal, setShowBespokeModal] = useState(openDesignerOnLoad && draft.product !== "CUSTOM");
  const [showSizeGuide, setShowSizeGuide] = useState(false);
  const [attachingAssetId, setAttachingAssetId] = useState<string | null>(null);
  const [selectedSize, setSelectedSize] = useState<SizeOption>(initialSize ?? "M");
  const [fabricOpen, setFabricOpen] = useState(false);
  const [price, setPrice] = useState<PriceResult | null>(null);
  const [loadingPrice, setLoadingPrice] = useState(false);
  const priceCacheRef = useRef(new Map<string, PriceResult>());
  const pendingFitRef = useRef(false);
  const lastRetryTokenRef = useRef(0);
  const priceRef = useRef<PriceResult | null>(null);
  useEffect(() => {
    priceRef.current = price;
  }, [price]);
  // Set only when /api/pricing/quote itself failed (non-2xx, or the fetch
  // rejected outright) -- distinct from price.message, which carries a
  // legitimate "no pricing configured"/"bulk quote" reason from a normal
  // 200 response. Keeping them separate means a transient failure never
  // gets mistaken for (or masks) a real pricing-unavailable state.
  const [priceError, setPriceError] = useState<string | null>(null);
  // Bumped by the "Retry pricing" affordance to re-run the pricing effect
  // on demand, independent of any product/fabric/quantity/placement change.
  const [pricingRetryToken, setPricingRetryToken] = useState(0);
  const [checkoutAfterAuth, setCheckoutAfterAuth] = useState(false);
  // Admin-set Bespoke/Custom quote -- see BuilderClientProps above. Cleared
  // optimistically the instant save() sends a materially different draft
  // (mirroring the server-side invalidation in actionUpdateDraft) so a
  // stale "quoted" price/enabled Checkout never lingers client-side after
  // a local edit the server has already invalidated.
  const [customQuoteUsdCents, setCustomQuoteUsdCents] = useState<number | null>(
    initialCustomQuoteUsdCents,
  );
  const [customQuoteNote, setCustomQuoteNote] = useState<string | null>(initialCustomQuoteNote);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Ids for optimistic "Your uploads" tiles until the server returns the real one.
  const tempUploadCounterRef = useRef(0);
  const fabricMenuRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origin: ArtworkTransform;
  } | null>(null);

  // previewRef (ref callback) attaches to .studio-bespoke-canvas, which is
  // portal-rendered by BespokeModal only once the user opens it -- well
  // after this component's first render. A ref callback fires exactly when
  // that attach/detach happens, so bespokeCanvasWidth (used below to
  // convert artworkTransform's fraction-based x/y into real px for the
  // CSS translate()) is never stuck at a stale/zero measurement.
  const { setRef: previewRef, nodeRef: previewNodeRef, width: bespokeCanvasWidth } =
    useMeasuredRefCallback<HTMLDivElement>();

  const qty = useMemo(() => clampQty(Number(state.quantity ?? 1)), [state.quantity]);
  // The active layer (the artwork being edited) as a layer, when there is one.
  const activeLayer = useMemo<EditorLayer | null>(() => {
    if (!artworkUrl || !state.primaryAssetId) return null;
    return {
      placement: activePlacement,
      assetId: state.primaryAssetId,
      url: artworkUrl,
      x: artworkTransform.x,
      y: artworkTransform.y,
      scale: artworkTransform.scale,
      rotation: artworkTransform.rotation ?? 0,
    };
  }, [activePlacement, artworkTransform, artworkUrl, state.primaryAssetId]);

  // Every artwork in the design, the active one first (it is what the
  // legacy primaryAssetId/artworkPlacement mirror on save).
  const allLayers = useMemo<EditorLayer[]>(
    () => (activeLayer ? [activeLayer, ...otherLayers.filter((l) => l.placement !== activeLayer.placement)] : otherLayers),
    [activeLayer, otherLayers],
  );

  const overlapWarning = useOverlapWarning(allLayers, state.product === "OVERSIZED" ? "OVERSIZED" : "FITTED", state.color === "BLACK" ? "BLACK" : "WHITE");

  // Placements carrying artwork -- these are what get priced and what the
  // placement cards show as selected.
  const selectedPlacements = useMemo<PlacementKey[]>(() => allLayers.map((layer) => layer.placement), [allLayers]);
  const pricingPlacements = useMemo<PlacementKey[]>(
    () => (selectedPlacements.length ? selectedPlacements : [activePlacement]),
    [activePlacement, selectedPlacements],
  );

  // Active fabrics from the admin catalog; never empty (a builder with no
  // fabric to pick would crash below), so it falls back to the defaults.
  const allFabricOptions: FabricOption[] = fabricCatalog && fabricCatalog.length > 0 ? fabricCatalog : DEFAULT_FABRICS;

  // Both fits offer every active fabric (Fix List 1.2). A combination without a
  // configured price shows the normal "pricing unavailable" state (and can't be
  // added to the bag) until an admin fills it in on the Prices page; the admin
  // dashboard warns while any cell is Not priced (Fix List 7.9).
  const fabricOptions = allFabricOptions;

  // The five placements in the Figma popup ("Back" is the full back).
  // Center Back is no longer offered, but stays visible on a design that
  // already uses it so that artwork can still be seen, edited or removed.
  const placementCards: Array<{ key: PlacementKey; label: string; image: string }> = [
    { key: "FULL_FRONT", label: "Full Front", image: "/images/placements/full-front.svg" },
    { key: "CENTER_FRONT", label: "Center Front", image: "/images/placements/center-front.svg" },
    // Left / Right Chest are the WEARER's left / right (8 Dec 2026): Left Chest draws on the viewer's right.
    // The card pictures (public/images/placements) show the same side.
    { key: "LEFT_CHEST", label: "Left Chest", image: "/images/placements/left-chest.svg" },
    { key: "RIGHT_CHEST", label: "Right Chest", image: "/images/placements/right-chest.svg" },
    { key: "FULL_BACK", label: "Full Back", image: "/images/placements/full-back.svg" },
    ...(activePlacement === "CENTER_BACK" ||
    initialLayers.some((layer) => layer.placement === "CENTER_BACK") ||
    otherLayers.some((layer) => layer.placement === "CENTER_BACK")
      ? [{ key: "CENTER_BACK" as PlacementKey, label: "Center Back", image: "/images/placements/center-back.svg" }]
      : []),
  ];

  const currentFabric =
    fabricOptions.find((fabric) => fabric.key === state.fabric) ?? fabricOptions[0];

  const currentColorLabel = state.color === "BLACK" ? "Black" : "White";

  const activeArtworkAsset = useMemo(() => {
    return (
      userAssets.find(
        (asset) => asset.id === state.primaryAssetId || asset.url === artworkUrl,
      ) ?? null
    );
  }, [artworkUrl, state.primaryAssetId, userAssets]);

  // One live fingerprint per garment side. It uses the same rotation (the live artworkTransform.rotation, which round-trips
  // through the persisted placement) and dpi (BASELINE_RENDER_DPI) the AI route computes, so a freshly generated mockup is
  // never immediately stale against its own just-persisted fingerprint.
  // One fingerprint per garment side, over every artwork on that side
  // (src/studio/artwork-layers.ts) -- identical to the old single-artwork
  // fingerprint for a one-artwork side, so existing mockups stay fresh.
  // Resolved product/color (never "CUSTOM") and the baseline dpi: exactly
  // what the AI route computes.
  const mockupProduct = resolveMockupProduct(state.product);
  const mockupColor = resolveMockupColor(state.color);
  const liveFingerprints = useMemo(
    () => ({
      front: sideFingerprint({ layers: layersForSide(allLayers, "front"), product: mockupProduct, color: mockupColor, dpi: BASELINE_RENDER_DPI }),
      back: sideFingerprint({ layers: layersForSide(allLayers, "back"), product: mockupProduct, color: mockupColor, dpi: BASELINE_RENDER_DPI }),
    }),
    [allLayers, mockupColor, mockupProduct],
  );

  // Generated mockups per side (front = the original state names).
  const sideMockups = {
    front: { aiUrl: aiMockupUrl, aiFp: aiMockupFingerprint },
    back: { aiUrl: backAiMockupUrl, aiFp: backAiMockupFingerprint },
  } as const;

  function isSideAiFresh(side: "front" | "back") {
    const live = liveFingerprints[side];
    const mockup = sideMockups[side];
    return Boolean(live && mockup.aiUrl && mockup.aiFp === live);
  }

  // Sides whose AI mockup is missing or out of date for the current design.
  const sidesNeedingGeneration = sidesWithLayers(allLayers).filter((side) => !isSideAiFresh(side));

  // Any design change makes the affected side's mockups stale on their own
  // (their fingerprint no longer matches liveFingerprints), and the other
  // side's mockups stay valid -- so nothing is thrown away here any more;
  // only a leftover error message is cleared.
  function discardMockups() {
    setMockupError(null);
  }

  // Fit the whole builder into the window with no page scroll. From
  // 1024px up, app/globals.css ("Figma pass", section 2) draws the design's
  // 1392x816 content area at its real size; this zooms it down as one
  // piece to fit the window (up to MAX_UPSCALE on large screens), and gives the
  // shell exactly the remaining viewport height. Below 1024px the layout
  // stacks and scrolls normally, so the variables are cleared.
  const shellRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const LAYOUT_WIDTH = 1392;
    const LAYOUT_HEIGHT = 816;
    // Large screens (e.g. 1920x1080) scale the composition up too rather
    // than leaving it at 1440 size with a band of empty space below.
    const MAX_UPSCALE = 1.25;
    const fit = () => {
      if (window.innerWidth < 1024) {
        shell.style.removeProperty("--studio-avail");
        shell.style.removeProperty("--studio-fit");
        return;
      }
      const top = shell.getBoundingClientRect().top + window.scrollY;
      const available = Math.max(0, window.innerHeight - top);
      const frame = shell.querySelector<HTMLElement>(".studio-builder-frame");
      const width = frame?.clientWidth ?? shell.clientWidth;
      shell.style.setProperty("--studio-avail", `${available}px`);
      shell.style.setProperty(
        "--studio-fit",
        String(Math.min(MAX_UPSCALE, available / LAYOUT_HEIGHT, width / LAYOUT_WIDTH)),
      );
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Placement/product each carry their own scale ceiling
  // (getEffectiveScaleBounds -- the same function the server's
  // resolvePlacement uses). Switching to a placement with a tighter ceiling
  // (e.g. from FULL_FRONT to LEFT_CHEST) must not leave an out-of-range
  // scale sitting in state that the server would silently reduce on
  // generation with no visual feedback -- re-clamp proactively instead.
  // Uses the functional setState form (no artworkTransform in deps) so this
  // can't loop, and only writes when the clamp actually changes something.
  useEffect(() => {
    const bounds = getEffectiveScaleBounds(state.product ?? "FITTED", state.color ?? "WHITE", activePlacement);
    setArtworkTransform((current) => {
      const clamped = clampArtworkScale(current.scale, bounds);
      return clamped === current.scale ? current : { ...current, scale: clamped };
    });
  }, [activePlacement, state.product, state.color]);

  useEffect(() => {
    if (artworkUrl || !state.primaryAssetId) return;

    const asset = userAssets.find((item) => item.id === state.primaryAssetId);
    if (asset?.url) {
      setArtworkUrl(asset.url);
      setUploadName(asset.fileName);
    }
  }, [artworkUrl, state.primaryAssetId, userAssets]);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!fabricOpen) return;
      if (!fabricMenuRef.current?.contains(event.target as Node)) {
        setFabricOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [fabricOpen]);

  // Everything that can change the price, and nothing else. Size is not in
  // it (the pricing engine has no size input), and a new-but-equal
  // placements array does not change it, so neither restarts a lookup.
  const priceKey = useMemo(
    () => JSON.stringify([state.product, state.fabric, qty, [...pricingPlacements].sort()]),
    [pricingPlacements, qty, state.fabric, state.product],
  );

  useEffect(() => {
    let cancelled = false;
    const [keyProduct, keyFabric, keyQty, keyPlacements] = JSON.parse(priceKey) as [
      ProductType | null,
      FabricType | null,
      number,
      PlacementKey[],
    ];

    // Prices are cached per (product, fabric, quantity, placements) so
    // switching size or going back to a combination already seen is instant
    // and never shows "Calculating...". Size is not part of the key: it
    // does not affect the price and must never trigger a lookup.
    const cached = priceCacheRef.current.get(priceKey);
    if (pricingRetryToken === lastRetryTokenRef.current && cached) {
      setPrice(cached);
      setPriceError(null);
      setLoadingPrice(false);
      return;
    }
    lastRetryTokenRef.current = pricingRetryToken;
    // Moving to or from Bespoke must never leave the other one's message on screen.
    if (priceRef.current && (priceRef.current.mode !== "standard" || keyProduct === "CUSTOM")) setPrice(null);

    async function loadPrice() {
      // Keep showing the last price while a new one loads rather than
      // flashing "Calculating..." over it.
      setLoadingPrice(priceRef.current == null);
      setPriceError(null);

      // Bounded: attempt 1 plus (at most) one retry for a transient
      // failure. A genuine non-transient failure (4xx, or retries
      // exhausted) breaks out and surfaces the real message instead of
      // looping.
      for (let attempt = 1; ; attempt++) {
        let res: Response;
        try {
          res = await fetch("/api/pricing/quote", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              product: keyProduct,
              fabric: keyFabric,
              quantity: keyQty,
              placements: keyPlacements,
            }),
          });
        } catch {
          // fetch() itself rejected (offline, DNS failure, connection
          // reset) -- as transient as a 429/5xx response, so it gets the
          // same bounded retry rather than immediately disabling checkout.
          if (attempt < PRICE_QUOTE_MAX_ATTEMPTS) {
            await new Promise((resolve) => setTimeout(resolve, PRICE_QUOTE_RETRY_DELAY_MS));
            if (cancelled) return;
            continue;
          }
          if (!cancelled) {
            setPrice(null);
            setPriceError("Could not reach the pricing service. Check your connection and try again.");
          }
          break;
        }

        if (res.ok) {
          const data = (await res.json().catch(() => null)) as PriceResult | null;
          if (!cancelled) {
            if (data) {
              if (data.mode === "standard") priceCacheRef.current.set(priceKey, data);
              setPrice(data);
            } else {
              setPrice(null);
              setPriceError("Pricing is temporarily unavailable.");
            }
          }
          break;
        }

        // Never store the API's error body ({ ok: false, error }) as a
        // PriceResult -- it doesn't have a `mode`, so price?.mode ===
        // "standard" would correctly stay false, but priceText's fallback
        // would silently show a generic message instead of the real,
        // often-actionable one below.
        const errorData = await res.json().catch(() => null);
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt < PRICE_QUOTE_MAX_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, PRICE_QUOTE_RETRY_DELAY_MS));
          if (cancelled) return;
          continue;
        }

        if (!cancelled) {
          setPrice(null);
          setPriceError(
            typeof errorData?.error === "string" ? errorData.error : "Pricing is temporarily unavailable.",
          );
        }
        break;
      }

      if (!cancelled) setLoadingPrice(false);
    }

    if (keyProduct && keyFabric) {
      void loadPrice();
    } else {
      setPrice(null);
      setPriceError(null);
    }

    return () => {
      cancelled = true;
    };
  }, [priceKey, pricingRetryToken]);

  // "Add to Bag": saves this build + the chosen size into the customer's
  // bag (see src/actions/bag-actions.ts) instead of jumping straight to
  // payment. The site header's bag badge listens for the event below.
  const addToBag = useCallback(async () => {
    setBagPending(true);
    setBagNotice(null);
    try {
      const result = await actionAddToBag(buildId, selectedSize, { keepEditing: true });
      if (result.ok) {
        window.dispatchEvent(new Event("tgfm:bag-changed"));
        if (editingBagItem) {
          router.push("/bag");
          return;
        }
        setBagNotice({ ok: true, text: "Added to bag" });
        // Fix List 5.1: carry on designing on a copy, so the item just added stays exactly as it is in the bag.
        const continueBuildId = await actionContinueAfterBag(buildId);
        if (continueBuildId) router.replace(`/studio/projects/${continueBuildId}/builder?size=${encodeURIComponent(selectedSize)}`);
      } else {
        setBagNotice({ ok: false, text: result.error });
      }
    } catch {
      setBagNotice({ ok: false, text: "Could not add to your bag. Please try again." });
    } finally {
      setBagPending(false);
    }
  }, [buildId, editingBagItem, router, selectedSize]);

  useEffect(() => {
    // "Signed in" closes the dialog -- but not while it is the refused session that makes the browser look signed in. Then only a new
    // sign-in from the dialog (handleAuthSubmit) or the customer closing it does. The old session is deliberately NOT signed out here:
    // requests still in flight would run as a guest and move the customer to a new, empty project.
    if (status !== "authenticated" || !showAuthModal || refusedSessionRef.current) return;

    setShowAuthModal(false);
    setAuthPassword("");
    if (checkoutAfterAuth) {
      setCheckoutAfterAuth(false);
      // An un-quoted Bespoke ("CUSTOM") build opens the no-payment request
      // intake; a quoted Bespoke build and every standard product go to the
      // Paymob checkout, unchanged.
      const isBespokeRequest = state.product === "CUSTOM" && customQuoteUsdCents == null;
      // The chosen S/M/L/XL travels with the add (the Builder never persists
      // it to BuildDraft -- see the schema comment on BagItem.size).
      if (buyNowAfterAuthRef.current) {
        buyNowAfterAuthRef.current = false;
        setBuyNowResume(true);
      } else if (isBespokeRequest) router.push(`/bespoke/new?buildId=${buildId}`);
      else if (state.product === "CUSTOM") router.push(`/checkout?buildId=${buildId}&size=${encodeURIComponent(selectedSize)}`);
      else void addToBag();
    } else {
      setShowBespokeModal(true);
    }
  }, [addToBag, buildId, checkoutAfterAuth, router, showAuthModal, status, state.product, customQuoteUsdCents, selectedSize]);

  function save(next: DraftDTO) {
    // Mirrors actionUpdateDraft's server-side quote invalidation
    // (src/actions/build-actions.ts) so the UI never shows a stale
    // "quoted" price/enabled Checkout for even one render after a local
    // edit the server is about to invalidate anyway.
    const changedFromQuotedState =
      state.product !== next.product ||
      state.color !== next.color ||
      state.fabric !== next.fabric ||
      state.quantity !== next.quantity ||
      (state.customNotes ?? null) !== (next.customNotes ?? null) ||
      (state.primaryAssetId ?? null) !== (next.primaryAssetId ?? null);

    if (changedFromQuotedState && customQuoteUsdCents != null) {
      setCustomQuoteUsdCents(null);
      setCustomQuoteNote(null);
    }

    setState(next);

    const fd = new FormData();
    fd.set("product", next.product ?? "");
    fd.set("color", next.color ?? "");
    fd.set("fabric", next.fabric ?? "");
    fd.set("quantity", String(next.quantity ?? 1));
    fd.set("customNotes", next.customNotes ?? "");
    fd.set("primaryAssetId", next.primaryAssetId ?? "");

    startTransition(() => actionUpdateDraft(buildId, fd));
  }


  // A brand-new project has product/color/fabric = NULL in the DB while the
  // builder shows FITTED / WHITE / ESSENTIALS_170 as defaults. Persist what
  // is on screen once, so checkout, the wishlist and product switching all
  // read the same selection the customer sees (previously they saw NULLs).
  useEffect(() => {
    if (draft.product && draft.color && draft.fabric) return;
    save(state);
    // Mount-only: `state` here is the just-initialised defaults.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist the design whenever its artworks change (debounced -- a drag
  // changes the active layer's x/y many times a second). The priced
  // placements in customNotes are kept in step on the client too: save()
  // (product/quantity/...) re-sends customNotes from local state, and must
  // never put back a stale placement list.
  const persistedLayersKeyRef = useRef<string | null>(null);
  const layersPayload = useMemo(
    () => allLayers.map(({ placement, assetId, x, y, scale, rotation }) => ({ placement, assetId, x, y, scale, rotation })),
    [allLayers],
  );
  const layersKey = JSON.stringify(layersPayload);
  // True while actionSwitchProduct swaps designs: the layers on screen are
  // being replaced and must not be saved (to either product) meanwhile.
  const switchingProductRef = useRef(false);
  useEffect(() => {
    if (persistedLayersKeyRef.current === null) {
      persistedLayersKeyRef.current = layersKey; // what the page loaded with
      return;
    }
    if (switchingProductRef.current) return;
    if (persistedLayersKeyRef.current === layersKey) return;

    const placements = layersPayload.map((layer) => layer.placement);
    if (placements.length) {
      setState((current) => {
        const nextNotes = upsertPlacementsInNotes(current.customNotes, placements);
        if (nextNotes === current.customNotes) return current;
        // Mirrors the server: a placement change voids an admin quote.
        setCustomQuoteUsdCents(null);
        setCustomQuoteNote(null);
        return { ...current, customNotes: nextNotes };
      });
    }

    const timer = window.setTimeout(() => {
      persistedLayersKeyRef.current = layersKey;
      void actionSaveArtworkLayers(buildId, layersPayload, state.product).catch(() => {
        // Not null (that means "initial load, skip"): any value that
        // differs from the next key makes the next change retry the save.
        persistedLayersKeyRef.current = "__save-failed__";
      });
    }, 700);
    return () => window.clearTimeout(timer);
    // state.product is read only to tag the save (see actionSaveArtworkLayers).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildId, layersKey, layersPayload]);

  // `keepTransform`: a cropped copy replaces the artwork in place, so it keeps
  // the position/size the customer already set instead of resetting them.
  // `crop`: the file is a crop of that original upload (stored as a derived
  // copy, hidden from "Your uploads").
  async function handleUpload(file: File, options: UploadOptions = {}) {
    setUploadFailure((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    // `stage`: the upload is NOT put on the shirt yet -- it floats over the tee
    // until the customer drags it into the placement frame (see placeStaged).
    if (!options.stage && !canAddArtworkToActivePlacement()) return;
    const refuse = (message: string) =>
      setUploadFailure({ message, previewUrl: URL.createObjectURL(file), file, options });
    if (!ALLOWED_ARTWORK_MIME_TYPES.has(file.type)) {
      refuse("Upload failed: please use a PNG, JPG, WEBP or SVG file.");
      return;
    }
    if (file.size <= 0) {
      refuse("Upload failed: this file is empty.");
      return;
    }
    if (file.size > MAX_ARTWORK_BYTES) {
      refuse("Upload failed: this file is too large (over 90 MB).");
      return;
    }

    const previousArtworkUrl = artworkUrl;
    const localUrl = URL.createObjectURL(file);
    if (!options.stage) {
      setUploadName(file.name);
      setArtworkUrl(localUrl);
      if (!options.keepTransform) {
        pendingFitRef.current = true;
        setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
      }
      discardMockups();
    }

    tempUploadCounterRef.current += 1;
    const tempId = `temp-upload-${tempUploadCounterRef.current}`;
    const newLocalAsset: UserAssetDTO = {
      id: tempId,
      buildId,
      url: localUrl,
      fileName: file.name,
      cropSourceId: options.crop?.sourceId ?? null,
      crop: options.crop?.meta ?? null,
    };
    setUserAssets((prev) => [newLocalAsset, ...prev]);
    if (options.stage) setStaged(newLocalAsset);

    const fd = new FormData();
    fd.set("fileName", file.name);
    fd.set("mimeType", file.type || "application/octet-stream");
    fd.set("sizeBytes", String(file.size || 0));
    if (options.crop) {
      fd.set("cropSourceAssetId", options.crop.sourceId);
      fd.set("cropMeta", JSON.stringify(options.crop.meta));
    }

    startTransition(() => {
      sendArtworkFile(buildId, file, fd)
        .then(() => actionCreateAssetForBuilder(buildId, fd))
        .then((res: CreatedAssetDTO) => {
        if (isRejectedUpload(res)) throw new Error(res.error);
        if (res && "id" in res && res.id) {
          const persistedUrl = res.url;
          // Re-uploading an image that's already in "Your uploads" (same
          // content hash) replaces its tile rather than adding a second one.
          const persisted: UserAssetDTO = {
            id: res.id,
            buildId: res.buildId ?? buildId,
            url: persistedUrl || localUrl,
            fileName: res.fileName ?? file.name,
            hash: res.artworkSha256 ?? null,
            cropSourceId: res.cropSourceAssetId ?? null,
            crop: parseCropMeta(res.cropMeta),
          };
          // Recorded synchronously, BEFORE any state update is queued: "Place it" can be pressed after this callback ran but before React
          // rendered the swap, and its handler is then still the previous render's one, which only knows the temporary copy (see placeStaged).
          resolvedUploadsRef.current.set(tempId, persisted);
          setUserAssets((prev) => withAssetFirst(prev, persisted, tempId));
          const placedEarly = placeWhenReadyRef.current === tempId;
          if (placedEarly) placeWhenReadyRef.current = null;
          // Still floating over the tee (not dropped in the frame yet): just
          // swap in the saved copy -- nothing is put on the shirt or saved.
          if (options.stage && !placedEarly) {
            setStaged((current) => (current?.id === tempId ? persisted : current));
            // Only release the local copy once the saved one can replace it.
            if (persistedUrl) URL.revokeObjectURL(localUrl);
            return;
          }
          // Promote the preview from the temporary blob: URL to the durable
          // server URL now that the upload is confirmed persisted -- only if
          // nothing else (replace/remove) has changed the preview in the
          // meantime, and only after the swap so the blob is never revoked
          // while it's still the visible src.
          if (persistedUrl) {
            setArtworkUrl((current) => (current === localUrl ? persistedUrl : current));
            URL.revokeObjectURL(localUrl);
          }
          save({
            ...state,
            primaryAssetId: res.id,
          });
        }
      }).catch((error) => {
        if (placeWhenReadyRef.current === tempId) placeWhenReadyRef.current = null;
        setStaged((current) => (current?.id === tempId ? null : current));
        setUserAssets((prev) => prev.filter((asset) => asset.id !== tempId));
        // Revert to whatever was showing before this attempt (not null) so a
        // failed replacement doesn't wipe out an already-selected artwork.
        setArtworkUrl((current) => (current === localUrl ? previousArtworkUrl : current));
        setUploadName("");
        // The chosen picture stays on screen (as the failure preview) instead of disappearing.
        setUploadFailure({ message: uploadFailureMessage(error), previewUrl: localUrl, file, options });
      });
    });
  }

  // Crop mode "Done": a new crop of `original`, or (null) back to the
  // untouched original. The position/size on the shirt stay as they were.
  async function applyCrop(result: CropResult, original: UserAssetDTO | null) {
    if (!original) return;
    if (!result) {
      if (original.buildId && original.buildId !== buildId) {
        await selectAsset(original);
        return;
      }
      setArtworkUrl(original.url);
      setUploadName(original.fileName);
      discardMockups();
      save({ ...state, primaryAssetId: original.id });
      return;
    }
    await handleUpload(result.file, { keepTransform: true, crop: { sourceId: original.id, meta: result.meta } });
  }

  // Pick-then-place: choosing (or uploading) an image puts it OVER the tee, and
  // the customer drags it into the placement frame. Nothing is committed to the
  // shirt until it is dropped there (or "Place it" is pressed).
  const [staged, setStaged] = useState<UserAssetDTO | null>(null);
  const placeWhenReadyRef = useRef<string | null>(null);
  // temporary upload id -> the saved copy, for uploads that finished (read by placeStaged, which may run with a stale `staged`)
  const resolvedUploadsRef = useRef(new Map<string, UserAssetDTO>());

  function stageAsset(asset: UserAssetDTO) {
    setMockupError(null);
    setStaged(asset);
  }

  function placeStaged() {
    let asset = staged;
    if (!asset) return;
    // The upload may have finished after the render this handler belongs to (its blob: URL is already revoked): use the saved copy.
    const saved = resolvedUploadsRef.current.get(asset.id);
    if (saved) asset = saved;
    if (!canAddArtworkToActivePlacement()) return;
    setStaged(null);
    if (asset.id.startsWith("temp-upload-")) {
      // Still uploading: show it now, and let the upload's completion save it.
      placeWhenReadyRef.current = asset.id;
      setUploadName(asset.fileName);
      setArtworkUrl(asset.url);
      pendingFitRef.current = true;
      setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
      discardMockups();
      return;
    }
    void selectAsset(asset);
  }

  // An image that fails to load is only treated as a BROKEN upload when the
  // server definitively says so (the file is gone/forbidden, or its bytes
  // can't be decoded as an image). A temporary network problem, a 5xx/429
  // answer or a local preview that was just swapped for the saved copy never
  // deletes a valid upload -- the image simply retries on the next render.
  const brokenCheckRef = useRef(new Set<string>());
  const removeBrokenArtwork = useCallback(
    (url: string) => {
      setUserAssets((prev) => {
        const next = prev.filter((asset) => asset.url !== url);
        return next.length === prev.length ? prev : next;
      });
      setStaged((current) => (current?.url === url ? null : current));
      if (artworkUrl === url) {
        setArtworkUrl(null);
        setUploadName("");
        setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
        setState((current) => ({ ...current, primaryAssetId: null }));
      }
      setMockupError("This image couldn't be uploaded. Please try a PNG or JPG.");
    },
    [artworkUrl],
  );
  const handleBrokenArtwork = useCallback(
    (url: string) => {
      if (url.startsWith("blob:") || brokenCheckRef.current.has(url)) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      brokenCheckRef.current.add(url);
      void (async () => {
        try {
          const res = await fetch(url, { cache: "no-store" });
          if (res.status === 408 || res.status === 429 || res.status >= 500) return; // temporary
          if (!res.ok) {
            removeBrokenArtwork(url);
            return;
          }
          // The file is there: only remove it if it really is not an image.
          const objectUrl = URL.createObjectURL(await res.blob());
          const decodes = await new Promise<boolean>((resolve) => {
            const probe = new Image();
            probe.onload = () => resolve(true);
            probe.onerror = () => resolve(false);
            probe.src = objectUrl;
          });
          URL.revokeObjectURL(objectUrl);
          if (!decodes) removeBrokenArtwork(url);
        } catch {
          // Network failure: keep the upload.
        } finally {
          brokenCheckRef.current.delete(url);
        }
      })();
    },
    [removeBrokenArtwork],
  );

  // The floating image never outlives the popup.
  useEffect(() => {
    if (!showBespokeModal) setStaged(null);
  }, [showBespokeModal]);

  async function selectAsset(asset: UserAssetDTO) {
    if (!canAddArtworkToActivePlacement()) return;
    // What the customer had before, to put back if the picked image cannot be attached.
    const previousView = { url: artworkUrl, name: activeArtworkAsset?.fileName ?? "", transform: artworkTransform };
    const restorePreviousView = () => {
      pendingFitRef.current = false;
      setArtworkUrl(previousView.url);
      setUploadName(previousView.name);
      setArtworkTransform(previousView.transform);
    };
    setArtworkUrl(asset.url);
    setUploadName(asset.fileName);
    pendingFitRef.current = true;
    setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
    discardMockups();

    if (!asset.buildId || asset.buildId === buildId) {
      setUserAssets((prev) => withAssetFirst(prev, asset));
      save({ ...state, primaryAssetId: asset.id });
      return;
    }

    setAttachingAssetId(asset.id);

    try {
      const attached = await actionAttachExistingAsset(buildId, asset.id);
      if (!attached?.id || !attached.url) {
        // The image is gone (or cannot be read): say so and leave the shirt as it was, instead of silently showing it.
        restorePreviousView();
        void alertDialog({ title: "Couldn't load artwork", message: "This artwork is no longer available. Please upload it again." });
        return;
      }

      const nextAsset: UserAssetDTO = {
        id: attached.id,
        buildId: attached.buildId,
        url: attached.url,
        fileName: attached.fileName,
        hash: attached.artworkSha256 ?? asset.hash ?? null,
      };

      // The attach copied the image into this project: show the copy, first,
      // in place of the tile that was clicked (never both).
      setUserAssets((prev) => withAssetFirst(prev, nextAsset, asset.id));
      setArtworkUrl(nextAsset.url);
      setUploadName(nextAsset.fileName);
      save({ ...state, primaryAssetId: nextAsset.id });
    } catch {
      restorePreviousView();
      void alertDialog({ title: "Couldn't load artwork", message: "Could not load this artwork. Please try again." });
    } finally {
      setAttachingAssetId(null);
    }
  }

  // The × on a "Your uploads" tile. Optimistic: the tile disappears at
  // once and comes back if the server refuses. Removing the artwork that's
  // currently on the shirt also takes it off the shirt (the server clears
  // it from the draft too -- see actionRemoveAsset).
  async function removeUserAsset(asset: UserAssetDTO) {
    // Confirmation happens in the popup itself (BespokeModal's in-tile
    // "Remove this upload?" prompt), so by here the customer has confirmed.
    if (removingAssetId) return;

    const isOnShirt =
      state.primaryAssetId === asset.id ||
      artworkUrl === asset.url ||
      activeArtworkAsset?.cropSourceId === asset.id;
    const previous = userAssets;
    // The same upload may be on several placements (and so may crops cut from it): all of them come off the shirt, not
    // only the one being edited.
    const goneIds = new Set([asset.id, ...userAssets.filter((item) => item.cropSourceId === asset.id).map((item) => item.id)]);
    const removedLayers = otherLayers.filter((layer) => goneIds.has(layer.assetId));
    if (removedLayers.length) setOtherLayers((prev) => prev.filter((layer) => !goneIds.has(layer.assetId)));
    setRemovingAssetId(asset.id);
    setUserAssets((prev) =>
      prev.filter(
        (item) =>
          item.id !== asset.id &&
          item.cropSourceId !== asset.id &&
          !(asset.hash && item.hash === asset.hash),
      ),
    );
    if (isOnShirt) removeSelectedArtwork();

    try {
      const result = await actionRemoveAsset(buildId, asset.id);
      if (!result.ok) throw new Error(result.error);
    } catch {
      setUserAssets(previous);
      if (removedLayers.length) setOtherLayers((prev) => [...prev, ...removedLayers]);
      void alertDialog({ title: "Couldn't remove upload", message: "Could not remove this upload. Please try again." });
    } finally {
      setRemovingAssetId(null);
    }
  }

  function removeSelectedArtwork() {
    pendingFitRef.current = false;
    setArtworkUrl(null);
    setUploadName("");
    setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
    discardMockups();
    save({ ...state, primaryAssetId: null });
  }

  function updateArtworkTransform(next: ArtworkTransform, aspectOverride?: number) {
    const product = state.product ?? "FITTED";
    const color = state.color ?? "WHITE";
    const bounds = getEffectiveScaleBounds(product, color, activePlacement);
    const scale = clampArtworkScale(next.scale, bounds);
    // The artwork's real shape: it can be dragged anywhere inside its frame
    // (and, when zoomed past the frame, slid without uncovering it).
    const dragBounds = getDragBounds(product, color, activePlacement, scale, aspectOverride ?? contentAspect ?? undefined);
    const { x, y } = clampArtworkPosition(next.x, next.y, dragBounds);
    setArtworkTransform({
      // x/y are fractions of the preview container's own width (see
      // src/studio/render/transform.ts), not raw px -- round to decimal
      // precision like scale, not to the nearest integer. Clamped to
      // getDragBounds first so the artwork can never be dragged off the
      // visible shirt canvas.
      x: Math.round(x * 10000) / 10000,
      y: Math.round(y * 10000) / 10000,
      scale,
      // P3-21c: preserved rather than dropped -- rebuilding the transform
      // without it made the first drag/zoom silently reset rotation to 0.
      rotation: clampArtworkRotation(next.rotation),
    });
    discardMockups();
  }

  function changeArtworkScale(scale: number) {
    updateArtworkTransform({
      ...artworkTransform,
      scale,
    });
  }

  function resetArtworkTransform() {
    updateArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
  }

  function handleArtworkPointerDown(event: ReactPointerEvent<HTMLImageElement>) {
    // The draggable overlay <img> only exists in the DOM when it's meant
    // to be interactive, so nothing more needs to gate the drag here.
    if (!artworkUrl) return;
    event.preventDefault();
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: artworkTransform,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleArtworkPointerMove(event: ReactPointerEvent<HTMLImageElement>) {
    const dragState = dragStateRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId) return;

    // previewRef is the drag surface, sized to the active side's real
    // template aspect ratio (BespokeModal's previewAspectRatio) -- square
    // for front, 2:3 portrait for back. BOTH deltas are divided by its
    // width regardless, since width is the unit artworkOffsetPx and
    // resolvePlacement read them back in; dividing y by the height here
    // would desync the drag from the render on back placements. Measured
    // live (not cached at pointerdown) since it's a cheap read and keeps
    // this correct even if the canvas were to resize mid-drag.
    const containerWidth = previewNodeRef.current?.getBoundingClientRect().width;
    if (!containerWidth) return;

    // The pixel delta is measured against the FLAT TEE canvas, so it is an
    // editor-space offset -- convert it back to template space before
    // adding it to the (template-space) origin, or the artwork would track
    // the cursor at the wrong rate and everything downstream (clamping,
    // persistence, the render) would receive the wrong numbers. This is
    // the exact inverse of the toEditorOffset applied in
    // bespokeArtworkTransform.
    const editorDelta = {
      x: (event.clientX - dragState.startX) / containerWidth,
      y: (event.clientY - dragState.startY) / containerWidth,
    };
    const templateDelta = toTemplateOffset(editorDelta, state.product, state.color, activePlacement);

    updateArtworkTransform({
      ...dragState.origin,
      x: dragState.origin.x + templateDelta.x,
      y: dragState.origin.y + templateDelta.y,
    });
  }

  function handleArtworkPointerUp(event: ReactPointerEvent<HTMLImageElement>) {
    if (dragStateRef.current?.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragStateRef.current = null;
  }



  function openCheckout() {
    if (!state.product || !state.color || !state.fabric) {
      void alertDialog({ title: "Complete your selection", message: "Choose a product, colour and fabric before continuing." });
      return;
    }

    // An un-quoted BESPOKE ("CUSTOM") build: no price, no payment. The CTA
    // submits a no-payment request (Builder -> BESPOKE -> Checkout ->
    // Create Bespoke Request); the tailored quote comes later. Once the
    // team has set a quote (customQuoteUsdCents), the same build instead
    // uses the normal Paymob checkout -- the "pay later" path, unchanged.
    const isBespokeRequest = state.product === "CUSTOM" && customQuoteUsdCents == null;
    const hasReadyPrice = isBespokeRequest
      ? true
      : state.product === "CUSTOM"
        ? customQuoteUsdCents != null
        : price?.mode === "standard";
    if (!hasReadyPrice) {
      void alertDialog({ title: "Pricing not ready", message: "We're still calculating your price. Please try again in a moment." });
      return;
    }

    // Bespoke requests still need an account (they are followed up by email); the bag and checkout don't (Fix List 5.5a).
    if (status !== "authenticated" && isBespokeRequest) {
      setCheckoutAfterAuth(true);
      setShowAuthModal(true);
      return;
    }

    if (isBespokeRequest) {
      continueCustomRequest();
    } else if (state.product === "CUSTOM") {
      // An admin-quoted bespoke build pays through the normal checkout.
      router.push(`/checkout?buildId=${buildId}&size=${encodeURIComponent(selectedSize)}`);
    } else {
      void addToBag();
    }
  }

  // BUY NOW: straight to checkout with the current design, colour, fabric,
  // size and quantity (no trip through the bag).
  const buyNowAfterAuthRef = useRef(false);

  const [buyNowPending, setBuyNowPending] = useState(false);
  // Set by the sign-in flow when the customer pressed Buy Now while signed
  // out: once the session exists, Buy Now runs again (with its full saves).
  const [buyNowResume, setBuyNowResume] = useState(false);
  useEffect(() => {
    if (!buyNowResume || status !== "authenticated") return;
    setBuyNowResume(false);
    void buyNow();
    // buyNow reads the latest state through the render it was created in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyNowResume, status]);

  async function buyNow() {
    if (buyNowPending) return;
    if (!state.product || !state.color || !state.fabric) {
      void alertDialog({ title: "Complete your selection", message: "Choose a product, colour and fabric before continuing." });
      return;
    }
    if (state.product === "CUSTOM" && customQuoteUsdCents == null) {
      continueCustomRequest();
      return;
    }
    if (state.product !== "CUSTOM" && price?.mode !== "standard") {
      void alertDialog({ title: "Pricing not ready", message: "We're still calculating your price. Please try again in a moment." });
      return;
    }
    // No sign-in wall: checkout works as a guest (Fix List 5.5a); an account is offered after the order.

    // Checkout reads the saved draft, so everything it needs must be durably
    // saved first -- not waiting on the debounced background saves.
    setBuyNowPending(true);
    try {
      const fd = new FormData();
      fd.set("product", state.product ?? "");
      fd.set("color", state.color ?? "");
      fd.set("fabric", state.fabric ?? "");
      fd.set("quantity", String(state.quantity ?? 1));
      fd.set("customNotes", state.customNotes ?? "");
      fd.set("primaryAssetId", state.primaryAssetId ?? "");
      await actionUpdateDraft(buildId, fd);
      if (allLayers.length) {
        await actionSaveArtworkLayers(
          buildId,
          allLayers.map(({ placement, assetId, x, y, scale, rotation }) => ({ placement, assetId, x, y, scale, rotation })),
          state.product,
        );
        // The mockup of this exact design must exist (and be current) before
        // paying; a failed generation stops here with the retry message.
        if (sidesNeedingGeneration.length && !(await runPreviewGeneration(allLayers))) return;
      }
      router.push(`/checkout?buildId=${buildId}&size=${encodeURIComponent(selectedSize)}`);
    } catch (error) {
      console.error("[studio] Buy Now could not save the design", error);
      setMockupError(PREVIEW_FAILED_MESSAGE);
    } finally {
      setBuyNowPending(false);
    }
  }

  function openCustomRequestPopup() {
    setShowCustomPopup(true);
  }

  function requestAuth(mode: AuthMode = "login") {
    setAuthMode(mode);
    setAuthError(null);
    setShowAuthModal(true);
  }

  // A design left over from an earlier visit is never dropped on the customer
  // unannounced: the first time the popup opens it asks whether to continue
  // it or start from a blank T-shirt. Changing colour, size or fabric within
  // the same visit keeps the design and never asks. Closing the question
  // (Escape / outside click) means Continue, so nothing is lost by accident.
  const designDecidedRef = useRef(initialLayers.length === 0 || openDesignerOnLoad || editingBagItem);

  function startFreshDesign() {
    pendingFitRef.current = false;
    setOtherLayers([]);
    setArtworkUrl(null);
    setUploadName("");
    setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
    setActivePlacement("CENTER_FRONT");
    setAiMockupUrl(null);
    setBackAiMockupUrl(null);
    setStaged(null);
    setMockupError(null);
    save({ ...state, primaryAssetId: null });
  }

  async function openBespokeBuilder() {
    if (status === "authenticated") {
      if (!designDecidedRef.current) {
        designDecidedRef.current = true;
        const startFresh = await confirmDialog({
          title: "Continue your last design?",
          message: "You have an unfinished design from your last visit.",
          confirmLabel: "Start fresh",
          cancelLabel: "Continue",
        });
        if (startFresh) startFreshDesign();
      }
      setShowBespokeModal(true);
      return;
    }

    requestAuth("login");
  }

  function switchAuthMode(mode: AuthMode) {
    setAuthMode(mode);
    setAuthError(null);
  }

  async function handleAuthSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const email = authEmail.trim().toLowerCase();
    const password = authPassword;

    if (!email || !password) {
      setAuthError("Enter your email and password.");
      return;
    }

    setAuthPending(true);
    setAuthError(null);

    try {
      if (authMode === "signup") {
        const registerResponse = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });

        if (!registerResponse.ok) {
          const data = await registerResponse.json().catch(() => null);
          throw new Error(data?.error ?? "Registration failed.");
        }
      }

      const result = await signIn("credentials", {
        redirect: false,
        email,
        password,
        callbackUrl: window.location.pathname,
      });

      if (!result) throw new Error("Unknown error.");
      if (result.error) throw new Error(authMode === "signup" ? SIGNUP_SIGNIN_FAILED_MESSAGE : "Invalid email or password.");

      refusedSessionRef.current = false;
      setShowAuthModal(false);
      setAuthPassword("");
      if (checkoutAfterAuth) {
        setCheckoutAfterAuth(false);
        const isBespokeRequest = state.product === "CUSTOM" && customQuoteUsdCents == null;
        if (buyNowAfterAuthRef.current) {
          buyNowAfterAuthRef.current = false;
          setBuyNowResume(true);
        } else if (isBespokeRequest) continueCustomRequest();
        else if (state.product === "CUSTOM") router.push(`/checkout?buildId=${buildId}&size=${encodeURIComponent(selectedSize)}`);
        else {
          void addToBag();
          router.refresh();
        }
      } else {
        setShowBespokeModal(true);
        router.refresh();
      }
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setAuthPending(false);
    }
  }

  // Bespoke is quoted individually over WhatsApp; the selected product is left untouched
  // (Bespoke has no price, so it must never replace a Fitted/Oversized pick).
  function bespokeWhatsAppUrl() {
    // Decision (8 Nov 2026): a short quote request only. The product, colour, fabric, size and quantity are
    // deliberately NOT part of the text.
    const message = "Hi TGFM, I'd like a quote for a bespoke piece";
    return `https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(message)}`;
  }

  function continueCustomRequest() {
    setShowCustomPopup(false);
    if (!WHATSAPP_CONFIGURED) {
      void alertDialog({
        title: "WhatsApp isn't available right now",
        message: "Please contact us by email and we'll come back with a quote.",
      });
      return;
    }
    // Opened first, straight from the click, so the browser allows the new tab.
    window.open(bespokeWhatsAppUrl(), "_blank", "noopener,noreferrer");
    // Then Bespoke becomes the selection: the page shows the quote message and
    // REQUEST A QUOTE (no price, no VAT line), and the button, the summary and
    // the price area all say Bespoke.
    if (state.product !== "CUSTOM") void switchProduct("CUSTOM" as ProductType);
  }

  // Single-select: picking a placement replaces the previous one, and
  // picking the current one again keeps it (never leaves none selected).
  // Make `key` the placement being edited: the current artwork (if any) is
  // parked in otherLayers and the artwork already on `key` (if any) is
  // loaded into the editor state. Nothing is lost either way.
  function switchPlacement(key: PlacementKey) {
    if (key === activePlacement) return;
    pendingFitRef.current = false;
    const target = otherLayers.find((layer) => layer.placement === key) ?? null;
    setOtherLayers((prev) => {
      const rest = prev.filter((layer) => layer.placement !== key);
      return activeLayer ? [...rest.filter((l) => l.placement !== activeLayer.placement), activeLayer] : rest;
    });
    setActivePlacement(key);
    if (target) {
      setArtworkUrl(target.url);
      setUploadName(target.fileName ?? "");
      setArtworkTransform({ x: target.x, y: target.y, scale: target.scale, rotation: target.rotation });
      setState((current) => ({ ...current, primaryAssetId: target.assetId }));
    } else {
      setArtworkUrl(null);
      setUploadName("");
      setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
      setState((current) => ({ ...current, primaryAssetId: null }));
    }
    setMockupError(null);
  }

  // Removes the artwork on `placement` (the × on a Selected Artwork card).
  function removeLayer(placement: PlacementKey) {
    setMockupError(null);
    if (placement === activePlacement) {
      removeSelectedArtwork();
      return;
    }
    setOtherLayers((prev) => prev.filter((layer) => layer.placement !== placement));
  }

  // Putting artwork on an EMPTY placement adds a layer -- refused past
  // MAX_ARTWORK_LAYERS. Replacing the artwork on a placement that already
  // has one is always allowed.
  function canAddArtworkToActivePlacement() {
    if (activeLayer) return true;
    if (otherLayers.length < MAX_ARTWORK_LAYERS) return true;
    setMockupError(`You can add up to ${MAX_ARTWORK_LAYERS} artworks. Remove one to add another.`);
    return false;
  }

  // Drag & drop from "Your uploads" onto the shirt: the artwork goes to the
  // placement nearest the drop point, among the placements of the side
  // currently shown (front or back), replacing whatever was there.
  function placementAtDropPoint(clientX: number, clientY: number): PlacementKey | null {
    const canvas = previewNodeRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const fx = (clientX - rect.left) / rect.width;
    const fy = (clientY - rect.top) / rect.height;
    const side = getPlacementSide(activePlacement);
    let best: { key: PlacementKey; distance: number } | null = null;
    for (const card of placementCards) {
      if (getPlacementSide(card.key) !== side) continue;
      const box = getEditorPlacementBox(state.product, state.color, card.key);
      // Placement boxes are width-anchored (height follows the artwork), so
      // use a square-ish box: its height in canvas-height units.
      const heightFrac = box.heightPct ?? (box.widthPct * rect.width) / rect.height;
      const cx = box.xPct + box.widthPct / 2;
      const cy = box.yPct + heightFrac / 2;
      const inside = fx >= box.xPct && fx <= box.xPct + box.widthPct && fy >= box.yPct && fy <= box.yPct + heightFrac;
      // Prefer the smallest box that contains the point (a chest box over
      // the full-front box it sits inside), else the nearest centre.
      const distance = (inside ? -1 / box.widthPct : 0) + Math.hypot(fx - cx, (fy - cy) * (rect.height / rect.width));
      if (!best || distance < best.distance) best = { key: card.key, distance };
    }
    return best?.key ?? null;
  }

  function dropAssetOnShirt(assetId: string, clientX: number, clientY: number) {
    const asset = userAssets.find((item) => item.id === assetId);
    const target = placementAtDropPoint(clientX, clientY);
    if (!asset || !target) return;
    const occupied = allLayers.some((layer) => layer.placement === target);
    if (!occupied && allLayers.length >= MAX_ARTWORK_LAYERS) {
      setMockupError(`You can add up to ${MAX_ARTWORK_LAYERS} artworks. Remove one to add another.`);
      return;
    }
    if (target === activePlacement) {
      void selectAsset(asset);
      return;
    }
    // switchPlacement's state lands on the next render; the effect below
    // then puts the dropped asset on the (new) active placement.
    pendingDropAssetRef.current = asset;
    switchPlacement(target);
  }

  const pendingDropAssetRef = useRef<UserAssetDTO | null>(null);
  useEffect(() => {
    const pending = pendingDropAssetRef.current;
    if (!pending) return;
    pendingDropAssetRef.current = null;
    void selectAsset(pending);
    // Runs once per placement switch caused by a drop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlacement]);

  // Each product type keeps its own design: switching parks the current
  // product's artworks + mockups on the server and loads the target
  // product's own (empty the first time) -- see actionSwitchProduct. So a
  // design and its generated mockups only ever appear on their own model.
  const [switchingProduct, setSwitchingProduct] = useState(false);
  async function switchProduct(next: ProductType, fabric?: FabricType | null) {
    if (switchingProduct) return;
    if (next === state.product) {
      if (fabric && fabric !== state.fabric) save({ ...state, fabric });
      return;
    }
    const currentLayers = layersPayload;
    switchingProductRef.current = true;
    setSwitchingProduct(true);

    // Show the target product straight away, with an empty design, until
    // the server answers with its real one.
    // primaryAssetId goes too: while it still names the old product's artwork, the "restore the primary artwork" effect
    // puts that artwork straight back onto the empty shirt.
    setState((current) => ({ ...current, product: next, primaryAssetId: null, ...(fabric ? { fabric } : {}) }));
    setCustomQuoteUsdCents(null);
    setCustomQuoteNote(null);
    setOtherLayers([]);
    setArtworkUrl(null);
    setUploadName("");
    setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
    setAiMockupUrl(null);
    setBackAiMockupUrl(null);
    setMockupError(null);

    try {
      const result = await actionSwitchProduct(buildId, { product: next, fabric, currentLayers });
      const [first, ...rest] = result.layers as EditorLayer[];
      setState((current) => ({
        ...current,
        product: result.product,
        fabric: result.fabric,
        customNotes: result.customNotes,
        primaryAssetId: first?.assetId ?? null,
      }));
      setOtherLayers(rest);
      if (first) {
        setActivePlacement(first.placement);
        setArtworkUrl(first.url);
        setUploadName(first.fileName ?? "");
        setArtworkTransform({ x: first.x, y: first.y, scale: first.scale, rotation: first.rotation });
      } else {
        setArtworkUrl(null);
        setUploadName("");
        setArtworkTransform(DEFAULT_ARTWORK_TRANSFORM);
      }
      setAiMockupUrl(result.mockups.front.aiUrl);
      setAiMockupFingerprint(result.mockups.front.aiFp);
      setBackAiMockupUrl(result.mockups.back.aiUrl);
      setBackAiMockupFingerprint(result.mockups.back.aiFp);
      // The loaded design is exactly what the server now holds -- don't
      // re-save it.
      persistedLayersKeyRef.current = JSON.stringify(
        (result.layers as EditorLayer[]).map(({ placement, assetId, x, y, scale, rotation }) => ({
          placement,
          assetId,
          x,
          y,
          scale,
          rotation,
        })),
      );
    } catch {
      void alertDialog({ title: "Couldn't switch product", message: "Could not switch the product. Please try again." });
      router.refresh();
    } finally {
      switchingProductRef.current = false;
      setSwitchingProduct(false);
    }
  }

  function selectFittedProduct() {
    void switchProduct("FITTED" as ProductType);
  }

  function selectOversizedProduct() {
    void switchProduct("OVERSIZED" as ProductType);
  }

  function selectBlackColor() {
    save({
      ...state,
      color: "BLACK" as GarmentColor,
    });
  }

  function selectWhiteColor() {
    save({
      ...state,
      color: "WHITE" as GarmentColor,
    });
  }

  function toggleFabricMenu() {
    setFabricOpen((value) => !value);
  }

  function selectFabric(fabric: FabricType) {
    save({
      ...state,
      fabric,
    });
    setFabricOpen(false);
  }

  function decreaseQuantity() {
    save({ ...state, quantity: Math.max(1, qty - 1) });
  }

  function increaseQuantity() {
    save({ ...state, quantity: Math.min(9999, qty + 1) });
  }

  function handleQuantityChange(event: ChangeEvent<HTMLInputElement>) {
    save({
      ...state,
      quantity: clampQty(Number(event.target.value)),
    });
  }

  function closeAuthModal() {
    refusedSessionRef.current = false;
    setShowAuthModal(false);
    setCheckoutAfterAuth(false);
    buyNowAfterAuthRef.current = false;
  }

  function toggleAuthMode() {
    switchAuthMode(authMode === "login" ? "signup" : "login");
  }

  function handleArtworkScaleChange(event: ChangeEvent<HTMLInputElement>) {
    changeArtworkScale(Number(event.target.value));
  }

  function handlePlacementClick(key: PlacementKey) {
    switchPlacement(key);
  }

  // "Save T-Shirt" just persists/closes -- it must NOT force product to
  // CUSTOM. This modal (openBespokeBuilder, the "Build Your T-Shirt"
  // button) is also the FITTED/OVERSIZED artwork editor, not only the
  // Bespoke request flow, so overwriting product here silently downgraded
  // an already-chosen FITTED/OVERSIZED selection to CUSTOM on every save,
  // which then failed the mockup route's product check on the next
  // "Generate AI Mockup" click even though the user never touched product.
  // continueCustomRequest() above is the only place that should set CUSTOM.
  // Save T-Shirt is the popup's single action: it generates the AI mockup
  // first whenever one is needed (none yet, or stale against the current
  // design -- the same condition that used to show a separate "Generate AI
  // Mockup" button), then persists placement + artwork and closes. A failed
  // generation keeps the popup open with the error, so nothing is lost.
  async function saveBespokeTShirt() {
    if (savePending || mockupPending) return;
    const layers = allLayers;

    // 1. Persist the whole design first: every layer, plus the legacy mirrors
    //    and the priced placements (actionSaveArtworkLayers). A failure keeps
    //    the popup open with the error so nothing is lost.
    setSavePending(true);
    try {
      await actionSaveArtworkLayers(
        buildId,
        layers.map(({ placement, assetId, x, y, scale, rotation }) => ({ placement, assetId, x, y, scale, rotation })),
      );
    } catch (error) {
      console.error("[studio] Could not save the design", error);
      setMockupError("We couldn't save your design. Please try again.");
      return;
    } finally {
      setSavePending(false);
    }

    // 2. Back to the Studio page straight away; the preview is made there,
    //    on the main photo, with its own progress and retry.
    setShowBespokeModal(false);
    window.setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 0);
    await runPreviewGeneration(layers);
  }

  // Makes the model preview for every side whose design changed (front and
  // back are generated separately) and stores the saved-artwork image used by
  // Wishlist/Bespoke/Admin (actionSaveArtwork, from the FRONT AI mockup -- a
  // back-only design simply has none). Also what "Try again" runs.
  async function runPreviewGeneration(layers: EditorLayer[]): Promise<boolean> {
    if (mockupPending) return false;
    // Gemini mockups are for signed-in customers (the server refuses guests too); ask before calling it. The free photo
    // preview (the default) also works for guests, so a guest can design and check out (Fix List 5.7).
    if (status !== "authenticated" && paidPreviewFor(false)) {
      requestAuth("login");
      setMockupError(SIGN_IN_FOR_PREVIEW_MESSAGE);
      return false;
    }
    if (sidesNeedingGeneration.length) {
      setMockupPending(true);
      setMockupError(null);
      try {
        // Front and back are independent, so they generate at the same time.
        const results = await Promise.all(sidesNeedingGeneration.map((side) => generateSideMockups(side, layers)));
        if (results.some((ok) => !ok)) return false;
      } finally {
        setMockupPending(false);
      }
    }

    try {
      const frontLayers = layersForSide(layers, "front");
      if (frontLayers.length) {
        const first = frontLayers[0];
        await actionSaveArtwork(buildId, {
          placement: first.placement,
          x: first.x,
          y: first.y,
          scale: first.scale,
          rotation: first.rotation,
        });
      }
    } catch (error) {
      console.error("[studio] Could not save the artwork preview", error);
      setMockupError(PREVIEW_FAILED_MESSAGE);
      return false;
    }
    return true;
  }

  async function handleAddToWishlist() {
    if (status !== "authenticated") {
      requestAuth("login");
      return;
    }
    setWishlistPending(true);
    setWishlistError(null);
    try {
      const result = await actionAddToWishlist(buildId, selectedSize);
      if (result.ok) {
        setInWishlist(true);
      } else {
        setWishlistError(result.error);
      }
    } catch {
      setWishlistError("Could not update your wishlist. Please try again.");
    } finally {
      setWishlistPending(false);
    }
  }

  // Bespoke never waits on a price lookup; Fitted/Oversized always show a price.
  const priceText =
    state.product === "CUSTOM"
      ? customQuoteUsdCents != null
        ? formatDisplayPrice(customQuoteUsdCents / 100, storeDisplay)
        : "Custom garments require a tailored quote."
      : loadingPrice
        ? "Calculating..."
        : price?.mode === "standard"
          ? formatDisplayPrice(price.total, storeDisplay)
          : (priceError ?? price?.message ?? "Pricing unavailable");

  // Shown in PriceCard's secondary-line slot only once quoted -- surfaces
  // the admin's note (if any) and always warns that further edits clear
  // the quote (matches actionUpdateDraft's invalidation rule exactly).
  const quotedSecondaryNote =
    state.product === "CUSTOM" && customQuoteUsdCents != null
      ? [customQuoteNote, "Quoted by our team. Changing your selection will require a new quote."]
          .filter(Boolean)
          .join(" ")
      : state.product === "CUSTOM"
        ? "" // Bespoke has no fixed price or shipping time.
        : deliveryEstimate
          ? `Incl. VAT. Ships in ${Math.min(deliveryEstimate.minDays, deliveryEstimate.maxDays)}-${Math.max(deliveryEstimate.minDays, deliveryEstimate.maxDays)} business days.`
          : undefined;

  const selectionSummary = [
    state.product === "FITTED"
      ? "FITTED"
      : state.product === "OVERSIZED"
        ? "OVERSIZED"
        : "BESPOKE",
    state.color === "BLACK" ? "BLACK" : "WHITE",
    currentFabric.gsm.replace(" Cotton", ""),
  ].join(" / ");


  // The CTA is enabled when the selection is complete AND either: a paid
  // product has a ready price, a Bespoke build has an admin quote, or a
  // Bespoke build has no quote yet (the CTA then opens a no-payment
  // request -- no price required).
  const isBespokeRequestCta = state.product === "CUSTOM" && customQuoteUsdCents == null;
  const canCheckout =
    Boolean(state.product && state.color && state.fabric) &&
    (isBespokeRequestCta ||
      (state.product === "CUSTOM" ? customQuoteUsdCents != null : price?.mode === "standard"));

  // Canonical placement geometry -- the same shared config the server
  // compositor and TryOn3DPreview use (src/studio/render/placement-config.ts
  // via placement-css.ts). The bespoke canvas is forced to the same 1:1
  // aspect ratio as the template images (.studio-bespoke-canvas in
  // app/globals.css), so this box lands in the same relative position here
  // as everywhere else -- no second, canvas-tuned table.
  // Same client-side trim-to-visible-content fix as TryOn3DPreview -- see
  // useTrimmedArtworkUrl.ts. Kept as a SEPARATE value from `artworkUrl`
  // (only used for the overlay <img src>) because BespokeModal also uses
  // the raw `artworkUrl` prop for asset-grid "is this the active asset"
  // identity comparisons, which must keep comparing against the real,
  // untrimmed asset URL.
  const bespokeOverlayArtworkUrl = useTrimmedArtworkUrl(artworkUrl);

  // Whether the artwork on the shirt is a transparent PNG or an opaque picture
  // (and whether it has a white background): shown to the customer under the
  // artwork tools. Read-only -- the image itself is never altered.
  const [artworkKind, setArtworkKind] = useState<ArtworkKind | null>(null);
  useEffect(() => {
    if (!artworkUrl) {
      setArtworkKind(null);
      return;
    }
    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (cancelled || probe.naturalWidth <= 0 || probe.naturalHeight <= 0) return;
      try {
        // a small copy is enough to read the border and the transparency share
        const scale = Math.min(1, 256 / Math.max(probe.naturalWidth, probe.naturalHeight));
        const w = Math.max(1, Math.round(probe.naturalWidth * scale));
        const h = Math.max(1, Math.round(probe.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(probe, 0, 0, w, h);
        setArtworkKind(classifyArtwork(ctx.getImageData(0, 0, w, h).data, w, h, 4));
      } catch {
        setArtworkKind(null); // unreadable canvas: no notice, nothing else changes
      }
    };
    probe.src = artworkUrl;
    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  // A newly placed artwork starts FITTED inside its print frame and centred
  // in it, so nothing is cut off until the customer zooms in on purpose. The
  // frame has a fixed shape (square, or wide for Center Front); an artwork
  // taller than that would otherwise overflow it at the default size.
  // Only new placements are fitted -- saved designs keep their transform.
  const [contentAspect, setContentAspect] = useState<number | null>(null);
  useEffect(() => {
    const url = artworkUrl;
    if (!url) {
      setContentAspect(null);
      return;
    }
    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (cancelled || probe.naturalWidth <= 0 || probe.naturalHeight <= 0) return;
      const frameAspect = getPlacementFrameAspect(activePlacement, state.product ?? "FITTED", state.color ?? "WHITE");
      // The visible content's shape (the same transparent-edge trim the
      // preview and the server apply), measured on this exact image.
      let contentW = probe.naturalWidth;
      let contentH = probe.naturalHeight;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = probe.naturalWidth;
        canvas.height = probe.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(probe, 0, 0);
          const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const { minX, minY, maxX, maxY } = scanAboveThresholdBBox(data, width, height, 4, false);
          if (maxX >= minX && maxY >= minY) {
            contentW = maxX - minX + 1;
            contentH = maxY - minY + 1;
          }
        }
      } catch {
        // Unreadable canvas: use the full image shape.
      }
      const artworkAspect = contentH / contentW;
      setContentAspect(artworkAspect);
      if (!pendingFitRef.current) return; // a saved / already placed artwork keeps its transform
      pendingFitRef.current = false;
      const box = getPlacementBox(state.product ?? "FITTED", state.color ?? "WHITE", activePlacement);
      updateArtworkTransform(
        {
          x: 0,
          y: (box.widthPct * (frameAspect - artworkAspect)) / 2,
          scale: Math.min(1, frameAspect / artworkAspect),
          rotation: 0,
        },
        artworkAspect,
      );
    };
    probe.src = url;
    return () => {
      cancelled = true;
    };
    // Runs when the artwork image changes; the rest is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artworkUrl]);

  // The popup's canvas is the FLAT tee, not the model photo, so the
  // canonical template-space placement box has to be expressed in the flat
  // tee's own canvas fractions before it can be used as a CSS box here --
  // otherwise a box tuned against a photo where the garment covers ~60% of
  // the width lands somewhere else entirely on a tee that fills its canvas.
  // getEditorPlacementStyle does exactly that remap (through both surfaces'
  // garment frames); it is NOT a second, canvas-tuned placement table.
  const bespokeArtworkStyle = useMemo(() => {
    if (!activePlacement) return {};
    return getEditorPlacementStyle(state.product, state.color, activePlacement);
  }, [activePlacement, state.product, state.color]);

  // What the Live Model Preview (outside the popup) shows on the model, per garment side: the Gemini mockup while it is FRESH
  // for that side's live design, otherwise nothing -- TryOn3DPreview then shows its own model photo with the live artwork
  // overlay (a live editor view, not a generated mockup). Preferring the mockup only while fresh matters: the instant the user
  // drags, zooms or swaps artwork it is dropped rather than leaving a stale photo of the previous design on the model.
  const modelPreviewMockups = useMemo(() => {
    const pick = (side: "front" | "back") => {
      const live = liveFingerprints[side];
      const m = sideMockups[side];
      if (live && m.aiUrl && m.aiFp === live) return { url: m.aiUrl, isStale: false };
      return { url: null, isStale: true };
    };
    return { front: pick("front"), back: pick("back") };
    // sideMockups is rebuilt every render from the state values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveFingerprints, aiMockupUrl, aiMockupFingerprint, backAiMockupUrl, backAiMockupFingerprint]);

  // The other artworks on the side being edited, drawn on the popup's flat
  // tee exactly like the active one (editor-space placement box + the
  // stored template-space offset converted with toEditorOffset), but not
  // draggable -- clicking one makes it the artwork being edited.
  const bespokeOtherLayers = useMemo(() => {
    const side = getPlacementSide(activePlacement);
    return otherLayers
      // never draw a leftover copy of the artwork being edited (same placement)
      .filter((layer) => getPlacementSide(layer.placement) === side && layer.placement !== activePlacement)
      .map((layer) => {
        const style = getEditorPlacementStyle(state.product, state.color, layer.placement);
        const base = typeof style.transform === "string" ? style.transform : "";
        const offset = toEditorOffset(layer, state.product, state.color, layer.placement);
        const { x: offsetX, y: offsetY } = artworkOffsetPx(offset, bespokeCanvasWidth);
        return {
          placement: layer.placement,
          url: layer.url,
          style,
          transform: `${base} translate(${offsetX}px, ${offsetY}px) scale(${layer.scale}) rotate(${layer.rotation}deg)`.trim(),
        };
      });
  }, [activePlacement, bespokeCanvasWidth, otherLayers, state.color, state.product]);

  const bespokeShirtSrc = useMemo(
    () => getBespokeShirtImage(state.product, state.color, activePlacement),
    [activePlacement, state.color, state.product],
  );

  const bespokeArtworkTransform = useMemo(() => {
    const baseTransform =
      typeof bespokeArtworkStyle.transform === "string" ? bespokeArtworkStyle.transform : "";
    // artworkTransform is stored in TEMPLATE space (that's what gets
    // persisted, validated and rendered); this canvas is the flat tee, so
    // the offset is converted into the tee's own canvas-width units first
    // -- the exact counterpart of the inverse conversion applied to drag
    // input in handleArtworkPointerMove.
    const editorOffset = toEditorOffset(artworkTransform, state.product, state.color, activePlacement);
    const { x: offsetX, y: offsetY } = artworkOffsetPx(editorOffset, bespokeCanvasWidth);
    // P3-21c: rotate last, about the artwork's own center -- matches the
    // server compositor (src/studio/render/composite.ts).
    return `${baseTransform} translate(${offsetX}px, ${offsetY}px) scale(${artworkTransform.scale}) rotate(${artworkTransform.rotation}deg)`.trim();
  }, [
    activePlacement,
    artworkTransform,
    bespokeArtworkStyle,
    bespokeCanvasWidth,
    state.color,
    state.product,
  ]);

  // Generates one garment side's Gemini mockup for the CURRENT design. Gemini is the only generator: a failure is reported to
  // the customer, nothing else stands in for it. The route requires a signed-in user (also enforced on the server); a 401 here
  // opens the sign-in dialog. Resolves true on success; the result is returned directly rather than via state because the
  // callers await it and their own closures would still see the pre-generation state.
  async function generateSideMockups(side: "front" | "back", layers: EditorLayer[]): Promise<boolean> {
    const sideLayers = layersForSide(layers, side).map(({ placement, assetId, x, y, scale, rotation }) => ({
      placement,
      assetId,
      x,
      y,
      scale,
      rotation,
    }));
    if (!sideLayers.length) return true;
    const body = JSON.stringify({ buildId, draftId, product: mockupProduct, color: mockupColor, layers: sideLayers });

    // Only the newest request per side may land: an older, slower answer must never overwrite a newer one. And a request
    // that hangs (dead connection, stalled upstream) is cut off after PREVIEW_REQUEST_TIMEOUT_MS so the customer is never
    // left waiting indefinitely -- the route itself gives up at 60s, so this only fires when the network itself is stuck.
    const requestId = (mockupRequestIdRef.current[side] += 1);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), PREVIEW_REQUEST_TIMEOUT_MS);

    try {
      // Show the exact composite straight away; the request below then swaps in Gemini's version of the same design.
      if (usesGeminiPrint() && status === "authenticated") {
        const quick = await fetch("/api/mockups/nanobanana", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...JSON.parse(body), quick: true }),
          signal: controller.signal,
        })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null);
        if (quick?.imageUrl && quick.fingerprint && mockupRequestIdRef.current[side] === requestId) {
          (side === "back" ? setBackAiMockupUrl : setAiMockupUrl)(quick.imageUrl);
          (side === "back" ? setBackAiMockupFingerprint : setAiMockupFingerprint)(quick.fingerprint);
        }
      }
      const aiRes = await fetch("/api/mockups/nanobanana", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      });
      const ai = await aiRes.json().catch(() => null);
      if (aiRes.status === 401) {
        // The browser can still hold a session the server no longer accepts (account removed or blocked, another database). Without this
        // the sign-in dialog closes itself at once and Save leads nowhere, for ever.
        refusedSessionRef.current = status === "authenticated";
        requestAuth("login");
        setMockupError(typeof ai?.error === "string" ? ai.error : SIGN_IN_FOR_PREVIEW_MESSAGE);
        return false;
      }
      if (aiRes.status === 429 || aiRes.status === 503) {
        // A usage limit: the server's wording tells the customer what happened.
        setMockupError(typeof ai?.error === "string" ? ai.error : PREVIEW_FAILED_MESSAGE);
        return false;
      }
      if (!aiRes.ok || !ai?.ok) throw new Error(ai?.error ?? "Could not generate mockup.");
      if (typeof ai.imageUrl !== "string" || !ai.imageUrl) throw new Error("Gemini did not return a mockup image.");
      const aiFp = typeof ai.fingerprint === "string" && ai.fingerprint ? ai.fingerprint : null;
      // A newer request for this side was started meanwhile: this answer is out of date.
      if (mockupRequestIdRef.current[side] !== requestId) return true;
      if (side === "back") {
        setBackAiMockupUrl(ai.imageUrl);
        setBackAiMockupFingerprint(aiFp);
      } else {
        setAiMockupUrl(ai.imageUrl);
        setAiMockupFingerprint(aiFp);
      }
      return true;
    } catch (error) {
      // The technical reason is for the developer (console / server logs);
      // the customer only ever sees the friendly message.
      console.error("[studio] Preview generation failed", error);
      setMockupError(PREVIEW_FAILED_MESSAGE);
      return false;
    } finally {
      window.clearTimeout(timer);
    }
  }

  // Photo previews are free and take a moment, so the realistic one (cloth folds on the print) replaces the flat live
  // overlay by itself after any design, product or colour change. One try per design state: a failure stays on screen with
  // its "Try again". In Gemini mode every preview spends credit, so only the customer's actions start one -- plus the new picture after a
  // colour or cut change (see paidVariantRegen below).
  const autoPreviewKey = sidesNeedingGeneration.map((side) => `${side}:${liveFingerprints[side]}`).join("|");
  const autoPreviewRef = useRef<{ tried: string; run: () => void }>({ tried: "", run: () => {} });

  // Paid (Gemini) previews never start on their own for design edits, but a new colour or cut leaves every side's mockup out of
  // date through no edit of the customer's, so those are regenerated for them. The design state right after the colour/cut
  // change is remembered; any later edit (drag, zoom, another artwork) changes the key and goes back to "on request".
  const variantKey = `${mockupProduct}|${mockupColor}`;
  const lastVariantRef = useRef(variantKey);
  const [variantRegenKey, setVariantRegenKey] = useState("");
  useEffect(() => {
    if (lastVariantRef.current === variantKey) return;
    lastVariantRef.current = variantKey;
    setVariantRegenKey(autoPreviewKey);
    // Only a change of colour or cut starts this; autoPreviewKey is read as it is at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variantKey]);
  const paidVariantRegen =
    paidPreviewFor(status === "authenticated") && status === "authenticated" && Boolean(autoPreviewKey) && variantRegenKey === autoPreviewKey;

  const previewQueued =
    (!paidPreviewFor(status === "authenticated") || paidVariantRegen) &&
    status !== "loading" &&
    !showBespokeModal &&
    Boolean(autoPreviewKey) &&
    autoPreviewRef.current.tried !== autoPreviewKey;
  useEffect(() => {
    autoPreviewRef.current.run = () => void runPreviewGeneration(allLayers);
  });
  useEffect(() => {
    if ((paidPreviewFor(status === "authenticated") && !paidVariantRegen) || status === "loading" || showBespokeModal || mockupPending || !autoPreviewKey) return;
    if (autoPreviewRef.current.tried === autoPreviewKey) return;
    // A paid preview waits a little longer, so someone clicking through colours spends credit once, on the one they stop on.
    const timer = window.setTimeout(() => {
      autoPreviewRef.current.tried = autoPreviewKey;
      autoPreviewRef.current.run();
    }, paidPreviewFor(status === "authenticated") ? 1400 : 900);
    return () => window.clearTimeout(timer);
  }, [autoPreviewKey, status, showBespokeModal, mockupPending, paidVariantRegen]);

  const authPopup =
    mounted && showAuthModal
      ? createPortal(
          <AuthModal
            authMode={authMode}
            authEmail={authEmail}
            authPassword={authPassword}
            authError={authError}
            authPending={authPending}
            submitDisabled={authPending || status === "loading"}
            onClose={closeAuthModal}
            onSelectLogin={() => switchAuthMode("login")}
            onSelectSignup={() => switchAuthMode("signup")}
            onToggleMode={toggleAuthMode}
            onSubmit={handleAuthSubmit}
            onEmailChange={(event) => setAuthEmail(event.target.value)}
            onPasswordChange={(event) => setAuthPassword(event.target.value)}
          />,
          document.body,
        )
      : null;

  const customPopup =
    mounted && showCustomPopup
      ? createPortal(
          <ArtworkModal
            onClose={() => setShowCustomPopup(false)}
            onContinueCustomRequest={continueCustomRequest}
          />,
          document.body,
        )
      : null;

  const sizeGuideModal =
    mounted && showSizeGuide
      ? createPortal(
          <SizeGuideModal
            modelNote={SIZE_GUIDE_MODEL_NOTE}
            onClose={() => setShowSizeGuide(false)}
          />,
          document.body,
        )
      : null;

  const bespokeModal =
    mounted && showBespokeModal
      ? createPortal(
          <BespokeModal
            bespokeShirtSrc={bespokeShirtSrc}
            artworkUrl={artworkUrl}
            overlayArtworkUrl={bespokeOverlayArtworkUrl}
            artworkKind={artworkKind}
            product={state.product}
            color={state.color}
            bespokeArtworkStyle={bespokeArtworkStyle}
            bespokeArtworkTransform={bespokeArtworkTransform}
            placementCards={placementCards}
            selectedPlacements={selectedPlacements}
            activePlacement={activePlacement}
            activeArtworkAsset={activeArtworkAsset}
            artworkTransform={artworkTransform}
            mockupPending={mockupPending}
            savePending={savePending}
            mockupError={mockupError}
            overlapWarning={overlapWarning}
            uploadFailure={uploadFailure ? { message: uploadFailure.message, previewUrl: uploadFailure.previewUrl } : null}
            onRetryUpload={() => {
              if (uploadFailure) void handleUpload(uploadFailure.file, uploadFailure.options);
            }}
            userAssets={userAssets}
            selectedPrimaryAssetId={state.primaryAssetId}
            attachingAssetId={attachingAssetId}
            previewRef={previewRef}
            onClose={() => setShowBespokeModal(false)}
            onArtworkPointerDown={handleArtworkPointerDown}
            onArtworkPointerMove={handleArtworkPointerMove}
            onArtworkPointerUp={handleArtworkPointerUp}
            onPlacementClick={handlePlacementClick}
            onAddArtworkClick={() => fileInputRef.current?.click()}
            onZoomOut={() => changeArtworkScale(artworkTransform.scale - 0.1)}
            onArtworkScaleChange={handleArtworkScaleChange}
            onZoomIn={() => changeArtworkScale(artworkTransform.scale + 0.1)}
            onResetArtworkTransform={resetArtworkTransform}
            onSelectAsset={stageAsset}
            stagedAsset={staged ? { id: staged.id, url: staged.url, fileName: staged.fileName } : null}
            onPlaceStaged={placeStaged}
            onCancelStaged={() => setStaged(null)}
            otherLayers={bespokeOtherLayers}
            layers={[...allLayers]
              // Stable order (the placement cards' order), so cards don't
              // jump around as the artwork being edited changes.
              .sort(
                (a, b) =>
                  placementCards.findIndex((card) => card.key === a.placement) -
                  placementCards.findIndex((card) => card.key === b.placement),
              )
              .map((layer) => ({ placement: layer.placement, url: layer.url, fileName: layer.fileName }))}
            onSelectLayer={switchPlacement}
            onRemoveLayer={removeLayer}
            onBrokenArtwork={handleBrokenArtwork}
            onDropAsset={dropAssetOnShirt}
            onRemoveAsset={(asset) => void removeUserAsset(asset)}
            removingAssetId={removingAssetId}
            onSaveTShirt={() => void saveBespokeTShirt()}
            onCropArtwork={applyCrop}
            onSelectColor={(c) => (c === "BLACK" ? selectBlackColor() : selectWhiteColor())}
            onSelectProduct={(fit) => (fit === "FITTED" ? selectFittedProduct() : selectOversizedProduct())}
            switchingProduct={switchingProduct}
          />,
          document.body,
        )
      : null;
  return (
    <>
      {authPopup}
      {customPopup}
      {sizeGuideModal}
      {bespokeModal}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          void handleUpload(file, { stage: showBespokeModal });
          event.currentTarget.value = "";
        }}
      />

      <main ref={shellRef} className="studio-builder-shell">
        <div className="studio-builder-frame">
          <div className="studio-builder-grid">
            <section className="studio-left-panel" aria-label="Product controls">
              <div className="studio-panel-header">
                <h1 className="studio-title">THE&nbsp;STUDIO</h1>   
                </div>

              <div className="studio-left-stack">
                <ProductSelector
                  product={state.product}
                  copy={productCopy}
                  onSelectFitted={selectFittedProduct}
                  onSelectOversized={selectOversizedProduct}
                  onRequestCustom={openCustomRequestPopup}
                />

                <ColorSelector
                  color={state.color}
                  currentColorLabel={currentColorLabel}
                  customColourIcon={CUSTOM_COLOUR_ICON}
                  onSelectBlack={selectBlackColor}
                  onSelectWhite={selectWhiteColor}
                  onRequestCustomColour={openCustomRequestPopup}
                />

                <FabricSelector
                  menuRef={fabricMenuRef}
                  currentFabric={currentFabric}
                  fabricOptions={fabricOptions}
                  selectedFabric={state.fabric}
                  open={fabricOpen}
                  onToggleOpen={toggleFabricMenu}
                  onSelectFabric={selectFabric}
                />
                <button
                  type="button"
                  className="studio-build-button"
                  onClick={openBespokeBuilder}
                >
                  Build Your T-Shirt
                </button>

                <div className="studio-save-row">
                  <span
                    className={cn(
                      "studio-save-dot",
                      isPending ? "studio-save-dot-pending" : "",
                    )}
                  />
                  <span>{isPending ? "Saving..." : "Saved"}</span>
                  <span className="studio-save-divider" />
                  <span>{placementsCount} placements</span>
                </div>
              </div>
            </section>

            {/* هنا بنباصي الـ activePlacement للبريفيو عشان يلف معاه */}
            <TryOn3DPreview
              product={state.product}
              color={state.color}
              artworks={allLayers}
              activePlacement={activePlacement}
              mockups={modelPreviewMockups}
              generatingSides={mockupPending || previewQueued ? sidesNeedingGeneration : []}
            />

            <section className="studio-right-panel" aria-label="Order controls">
              <div className="studio-right-sticky">
                {(mockupPending || previewQueued) && sidesNeedingGeneration.length > 0 && !showBespokeModal ? (
                  <div className="studio-mockup-status" role="status" aria-live="polite" data-testid="preview-status">
                    <span className="studio-mockup-spinner" aria-hidden="true" />
                    <div className="studio-mockup-status-text">
                      <div className="studio-mockup-status-title">Creating your preview…</div>
                      <div className="studio-mockup-status-sub">This takes a few seconds. Your design is saved.</div>
                    </div>
                    <span className="studio-mockup-bar" aria-hidden="true" />
                  </div>
                ) : null}

                {mockupError && !showBespokeModal && !(mockupPending && sidesNeedingGeneration.length > 0) ? (
                  <div className="studio-mockup-status studio-mockup-status-error" role="alert" data-testid="preview-error">
                    <div className="studio-mockup-status-text">
                      <div className="studio-mockup-status-title">{mockupError}</div>
                      {mockupError === PREVIEW_FAILED_MESSAGE ? (
                        <button
                          type="button"
                          className="studio-mockup-retry"
                          onClick={() => void runPreviewGeneration(allLayers)}
                        >
                          Try again
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                <PriceCard
                  priceText={priceText}
                  onRetry={priceError ? () => setPricingRetryToken((token) => token + 1) : undefined}
                  secondaryNote={quotedSecondaryNote}
                />

                <div className="studio-right-divider" />

                <QuantitySelector
                  quantity={qty}
                  onDecrease={decreaseQuantity}
                  onQuantityChange={handleQuantityChange}
                  onIncrease={increaseQuantity}
                />
                <div className="studio-right-divider studio-right-divider-soft" />

                <div className="studio-field-block">
                  <div className="studio-size-header">
                    <div>
                      <div className="studio-right-label">Size</div>
                    </div>

                    <button
                      type="button"
                      className="studio-size-guide-link"
                      onClick={() => setShowSizeGuide(true)}
                    >
                      Size Guide
                    </button>
                  </div>

                  <div className="studio-size-grid">
                    {(["S", "M", "L", "XL"] as const).map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setSelectedSize(size)}
                        className={cn(
                          "studio-size-button",
                          selectedSize === size ? "studio-size-button-active" : "",
                        )}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                </div>

                {editingBagItem ? (
                  <div role="status" className="mb-3 flex items-start justify-between gap-3 rounded-xl border border-black/15 bg-black/[.04] px-4 py-3 text-xs leading-5">
                    <span>
                      <strong className="block text-[13px]">Editing your bag item</strong>
                      Change the product, colour, fabric, size, quantity or design, then press Update Bag.
                    </span>
                    <a href="/bag" className="shrink-0 font-semibold underline">Cancel</a>
                  </div>
                ) : null}

                <div className="studio-summary-card studio-summary-card-sticky">
                  <div className="studio-summary-label">Selection Summary</div>
                  <div className="studio-summary-value">{selectionSummary}</div>
                </div>

                <div className="studio-action-row">
<CheckoutButton
  onCheckout={openCheckout}
  disabled={!canCheckout || savePending || bagPending}
  label={isBespokeRequestCta ? "Request a Quote" : justAdded ? "✓ Added" : bagPending ? (editingBagItem ? "Updating..." : "Adding...") : editingBagItem ? "Update Bag" : "Add to Bag"}
/>

                  <button
                    type="button"
                    className="studio-wishlist-button"
                    onClick={() => void handleAddToWishlist()}
                    disabled={wishlistPending || inWishlist}
                  >
                    {inWishlist
                      ? "In Your Wishlist"
                      : wishlistPending
                        ? "Adding..."
                        : "Add To Wishlist"}
                  </button>
                </div>
                <button
                  type="button"
                  className="studio-build-button"
                  style={{ marginTop: 12 }}
                  onClick={buyNow}
                  disabled={!canCheckout || savePending || bagPending || mockupPending || buyNowPending}
                >
                  {buyNowPending ? "Please wait…" : "Buy Now"}
                </button>
                {wishlistError ? (
                  <p className="mt-2 text-xs text-red-600">{wishlistError}</p>
                ) : null}
                {bagNotice && !bagNotice.ok ? (
                  <p role="alert" className="studio-bag-error">{bagNotice.text}</p>
                ) : null}
                {bagNotice?.ok && mounted
                  ? createPortal(
                      <div role="status" aria-live="polite" className="studio-bag-toast">
                        <span>✓ {bagNotice.text}</span>
                        <a href="/bag">View bag</a>
                      </div>,
                      document.body,
                    )
                  : null}

                <div className="studio-right-divider" />

                <div className="studio-product-info">
                  <div className="studio-info-title">Product Info</div>

                  <p>
                    100% cotton, {currentFabric.gsm.match(/\d+\s*GSM/i)?.[0].replace(/\s+/g, " ").toUpperCase() ?? currentFabric.gsm.replace(/\s*Cotton$/i, "")}. Printed once you place your order.
                  </p>
                </div>

                <div className="studio-model-note">
                  {SIZE_GUIDE_MODEL_NOTE}
                </div>

                {WHATSAPP_CONFIGURED ? (
                  <a
                    href={WHATSAPP_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-live-assistance"
                  >
                    Live Assistance
                  </a>
                ) : null}
              </div>
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
