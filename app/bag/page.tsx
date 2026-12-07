import AccountNav from "src/components/site/AccountNav";
import { designTitle } from "src/lib/design-title";
import { getStoreDisplay } from "src/lib/store-display";
import { formatDisplayPrice } from "src/pricing/display";
import Link from "next/link";
import { getUserId } from "src/studio/authz"; // database-backed: a blocked user is signed out
import { prisma } from "src/lib/prisma";
import { actionRemoveFromBagForm, actionSetDesignQuantityForm } from "src/actions/bag-actions";
import { quoteCart } from "src/lib/orders/cart-checkout";
import { CheckoutError } from "src/lib/orders/errors";
import { formatMinorPrice } from "src/pricing/display";
import BagSync from "./BagSync";
import { computePrice } from "src/pricing/engine";
import { draftPricedPlacements } from "src/lib/orders/draft-placements";
import { designSidePreviews } from "src/lib/mockup-preview";
import { PAGE_BUTTON_CLASS } from "src/components/site/ProductCard";

export const dynamic = "force-dynamic";

function label(value: string | null): string {
  if (!value) return "—";
  return value.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export default async function BagPage() {
  // Signed out with no guest bag yet: an empty bag (no sign-in wall -- guest checkout, Fix List 5.5a).
  const userId = await getUserId();

  const items = !userId ? [] : await prisma.bagItem.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      buildId: true,
      size: true,
      createdAt: true,
      updatedAt: true,
      build: {
        select: {
          name: true,
          draft: {
            select: {
              product: true,
              color: true,
              fabric: true,
              quantity: true,
              customNotes: true,
              primaryAssetId: true,
              artworkPlacement: true,
              artworkLayers: true,
              aiMockupId: true,
              aiMockupFingerprint: true,
              backAiMockupId: true,
              backAiMockupFingerprint: true,
            },
          },
        },
      },
    },
  });

  // Builds from the bag that were already paid for (after being added), so
  // the bag can say "Ordered" instead of inviting a second checkout.
  const paid = items.length
    ? await prisma.order.findMany({
        where: { userId, buildId: { in: items.map((item) => item.buildId) }, paymentStatus: "PAID" },
        select: { id: true, buildId: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      })
    : [];

  const display = await getStoreDisplay();
  const rows = await Promise.all(
    items.map(async (item) => {
      const draft = item.build.draft;
      let priceText = "—";
      let sellable = false;
      if (draft?.product && draft.fabric) {
        const price = await computePrice({
          product: draft.product,
          fabric: draft.fabric,
          quantity: draft.quantity,
          placements: draftPricedPlacements(draft),
        }).catch(() => null);
        if (price?.mode === "standard") {
          priceText = formatDisplayPrice(price.total, display);
          sellable = true;
        } else if (price) {
          priceText = price.message;
        }
      }
      const order = paid.find((candidate) => candidate.buildId === item.buildId && candidate.createdAt >= item.createdAt);
      // The design's own current mockup, or the plain garment of the right
      // cut and colour -- never a stale picture of another design.
      const views = draft ? designSidePreviews(draft) : [];
      return { item, draft, priceText, sellable, views, orderId: order?.id ?? null };
    }),
  );

  // One checkout and one payment for the whole bag: the total comes from the same code the order is created with.
  let cartTotal: { text: string } | { problem: string } | null = null;
  if (rows.length) {
    try {
      const quote = await quoteCart(userId!);
      cartTotal = { text: formatMinorPrice(quote.totals.totalPaymentCents, quote.totals.paymentCurrency) };
    } catch (error) {
      cartTotal = { problem: error instanceof CheckoutError ? error.message : "Checkout is unavailable right now. Please try again shortly." };
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f1ed] px-4 py-12 text-black">
      <BagSync count={rows.length} />
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-black/60">Account</p>
            <h1 className="mt-2 ui-page-title font-semibold">Your Bag</h1>
            {rows.length ? <p className="mt-2 text-base text-black/60">{rows.length} item{rows.length === 1 ? "" : "s"} · One checkout for everything in your bag</p> : null}
          </div>
          <Link href="/studio" className={PAGE_BUTTON_CLASS}>
            Open Studio
          </Link>
        </div>

        <AccountNav />

        {rows.length === 0 ? (
          <div className="mt-10 bg-white p-12 text-center shadow-sm">
            <p className="text-lg font-semibold">Your Bag is empty</p>
            <p className="mx-auto mt-2 max-w-sm text-sm text-black/60">
              Press “Add to Bag” on a design in the Studio and it will show up here, ready to check out.
            </p>
            <Link href="/studio" className={`${PAGE_BUTTON_CLASS} mt-6`}>
              Start your design
            </Link>
          </div>
        ) : (
          // Fix List 5.2/5.3: small picture left, order summary + big Checkout on the right (stays on screen while
          // scrolling); on phones the Checkout button is stuck to the bottom of the screen.
          <div className="mt-8 grid gap-6 pb-24 lg:grid-cols-[1fr_360px] lg:pb-0">
            <section className="bg-white p-5 shadow-sm sm:p-6" aria-label="Items in your bag">
              <h2 className="border-b border-black/15 pb-3 text-lg font-semibold">Your bag ({rows.length})</h2>
              <ul className="divide-y divide-black/10">
                {rows.map(({ item, draft, priceText, sellable, views, orderId }) => (
                  <li key={item.id} className="flex gap-4 py-4">
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden bg-[#f3f1ed]">
                      {views[0]?.url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- auth-gated API image
                        <img src={views[0].url} alt="Design preview" className="h-full w-full object-contain" />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-semibold leading-tight">
                        {label(draft?.product ?? null)} T-shirt, {label(draft?.color ?? null)}, {item.size}
                      </p>
                      <p className="mt-0.5 text-sm text-black/60">
                        {designTitle({ name: item.build.name, product: draft?.product, color: draft?.color })} · {label(draft?.fabric ?? null)}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                        <span className="font-semibold">{priceText}</span>
                        {draft?.product === "CUSTOM" || orderId ? (
                          <span>Qty {draft?.quantity ?? 1}</span>
                        ) : (
                          <span className="inline-flex items-center border border-black/20" role="group" aria-label="Quantity">
                            <form action={actionSetDesignQuantityForm}>
                              <input type="hidden" name="buildId" value={item.buildId} />
                              <input type="hidden" name="quantity" value={Math.max(1, (draft?.quantity ?? 1) - 1)} />
                              <button type="submit" aria-label="One fewer" disabled={(draft?.quantity ?? 1) <= 1} className="h-10 w-10 text-lg disabled:opacity-30">−</button>
                            </form>
                            <span className="min-w-8 text-center">{draft?.quantity ?? 1}</span>
                            <form action={actionSetDesignQuantityForm}>
                              <input type="hidden" name="buildId" value={item.buildId} />
                              <input type="hidden" name="quantity" value={(draft?.quantity ?? 1) + 1} />
                              <button type="submit" aria-label="One more" className="h-10 w-10 text-lg">+</button>
                            </form>
                          </span>
                        )}
                        {orderId ? (
                          <Link href={`/orders/${orderId}`} className="underline underline-offset-4">View order</Link>
                        ) : !sellable ? (
                          <span className="text-[#b00020]">Unavailable</span>
                        ) : null}
                        <Link href={`/studio/projects/${item.buildId}/builder?edit=1&size=${encodeURIComponent(item.size)}`} className="underline underline-offset-4">
                          Edit
                        </Link>
                        <form action={actionRemoveFromBagForm}>
                          <input type="hidden" name="itemId" value={item.id} />
                          <button type="submit" className="underline underline-offset-4">Remove</button>
                        </form>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <aside className="h-fit bg-white p-6 shadow-sm lg:sticky lg:top-24" aria-label="Order summary">
              <h2 className="text-lg font-semibold">Order summary</h2>
              {cartTotal && "text" in cartTotal ? (
                <>
                  <p className="mt-4 flex justify-between text-base"><span>Total</span><strong>{cartTotal.text}</strong></p>
                  <Link href="/checkout?cart=1" className="mt-5 flex h-14 w-full items-center justify-center bg-black text-base font-semibold uppercase tracking-wide text-white">
                    Checkout
                  </Link>
                </>
              ) : (
                <>
                  <p className="mt-4 text-sm text-black/60">{cartTotal && "problem" in cartTotal ? cartTotal.problem : ""}</p>
                  <span className="mt-5 flex h-14 w-full items-center justify-center bg-black/30 text-base font-semibold uppercase tracking-wide text-white">Checkout</span>
                </>
              )}
            </aside>

            {cartTotal && "text" in cartTotal ? (
              <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-4 border-t border-black/10 bg-white p-3 lg:hidden">
                <div className="shrink-0 text-sm">
                  <p className="text-black/60">Total</p>
                  <p className="text-base font-semibold">{cartTotal.text}</p>
                </div>
                <Link href="/checkout?cart=1" className="flex h-14 flex-1 items-center justify-center bg-black text-base font-semibold uppercase tracking-wide text-white">
                  Checkout
                </Link>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </main>
  );
}
