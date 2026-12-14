import Link from "next/link";
import { redirect } from "next/navigation";
import { getUserId } from "src/studio/authz"; // database-backed: a blocked user is signed out
import { prisma } from "src/lib/prisma";
import { actionOpenWishlistItem, actionRemoveFromWishlistForm } from "src/actions/wishlist-actions";
import { designTitle } from "src/lib/design-title";
import AccountNav from "src/components/site/AccountNav";
import RemoveWishlistButton from "./RemoveWishlistButton";
import { PAGE_BUTTON_CLASS } from "src/components/site/ProductCard";
import WishlistThumb from "./WishlistThumb";
import { normalizeArtworkLayers } from "src/studio/artwork-layers";
import { designSidePreviews, mockupColor, mockupProduct } from "src/lib/mockup-preview";

export const dynamic = "force-dynamic";

function label(value: string | null): string {
  if (!value) return "—";
  return value
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default async function WishlistPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const notice = (await searchParams).notice;
  const userId = await getUserId();
  if (!userId) redirect("/login?callbackUrl=/wishlist");

  const items = await prisma.wishlistItem.findMany({
    where: { userId: userId },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      buildId: true,
      artworkId: true,
      product: true,
      color: true,
      fabric: true,
      quantity: true,
      size: true,
      placements: true,
      design: true,
      updatedAt: true,
      build: { select: { name: true } },
    },
  });

  return (
    <main className="min-h-screen bg-[#f3f1ed] px-4 py-12 text-black">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-black/60">Account</p>
            <h1 className="mt-2 ui-page-title font-semibold">Your Wishlist</h1>
            <p className="mt-2 text-base text-black/60">{items.length ? `${items.length} saved design${items.length === 1 ? "" : "s"}` : "Designs you save appear here."}</p>
          </div>
          <Link href="/studio" className={PAGE_BUTTON_CLASS}>
            Open Studio
          </Link>
        </div>

        <AccountNav />

        {notice === "design-unavailable" ? (
          <p role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Some artwork in that design is no longer available, so it couldn&apos;t be reopened. Please start it again in the Studio.
          </p>
        ) : null}

        {items.length === 0 ? (
          <div className="mt-10 rounded-2xl bg-white p-12 text-center shadow-sm">
            <p className="text-lg font-semibold">Your Wishlist is empty</p>
            <p className="mx-auto mt-2 max-w-sm text-sm text-black/60">
              Designs you save in the Studio will appear here.
            </p>
            <Link href="/studio" className={`${PAGE_BUTTON_CLASS} mt-6`}>
              Start your design
            </Link>
          </div>
        ) : (
          // Fix List 8.15: the same layout as the bag -- small picture on the left, details beside it, then the buttons.
          <section className="mt-8 bg-white p-5 shadow-sm sm:p-6" aria-label="Your saved designs">
            <ul className="divide-y divide-black/10">
              {items.map((item) => {
                const design = item.design && typeof item.design === "object" ? (item.design as Record<string, unknown>) : null;
                const mockups = (design?.mockups && typeof design.mockups === "object" ? design.mockups : {}) as Record<string, string | null>;
                const title = designTitle({ name: item.build?.name, product: item.product, color: item.color });
                const layers = normalizeArtworkLayers(design?.layers);
                const views = designSidePreviews(
                  {
                    product: item.product,
                    color: item.color,
                    aiMockupId: mockups.aiMockupId,
                    aiMockupFingerprint: mockups.aiMockupFingerprint,
                    backAiMockupId: mockups.backAiMockupId,
                    backAiMockupFingerprint: mockups.backAiMockupFingerprint,
                  },
                  layers,
                );
                return (
                  <li key={item.id} className="flex flex-wrap items-start gap-4 py-4">
                    <div className="flex gap-2 bg-[#f3f1ed]">
                      {views.map((view) => (
                        <WishlistThumb
                          key={view.side}
                          view={view}
                          layers={layers}
                          product={mockupProduct(item.product)}
                          color={mockupColor(item.color)}
                          alt={`${label(item.color)} ${label(item.product)} T-shirt, ${view.label.toLowerCase()}`}
                        />
                      ))}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-semibold leading-tight">
                        {label(item.product)} T-shirt, {label(item.color)}, {item.size ?? "—"}
                      </p>
                      <p className="mt-0.5 text-sm text-black/60">
                        {title} · {label(item.fabric)} · Qty {item.quantity}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <form action={actionOpenWishlistItem}>
                          <input type="hidden" name="itemId" value={item.id} />
                          <button type="submit" className={PAGE_BUTTON_CLASS}>
                            Open in Studio
                          </button>
                        </form>
                        <RemoveWishlistButton action={actionRemoveFromWishlistForm} itemId={item.id} name={title} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
