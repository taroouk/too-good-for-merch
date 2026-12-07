"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { formatMinorPrice } from "src/pricing/display";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { actionSetDesignQuantity } from "src/actions/bag-actions";
import { deliveryRangeText, type DeliveryEstimate } from "src/lib/delivery-estimate";
import {
  COUNTRIES,
  DEFAULT_COUNTRY_CODE,
  composeInternationalPhone,
  countryFlag,
  findCountry,
} from "src/lib/geo/countries";

type BuildQuote = {
  build: {
    id: string;
    name: string | null;
    draft: {
      product: string | null;
      color: string | null;
      fabric: string | null;
      quantity: number;
    };
  };
  // Customer-facing product name ("Customised T-shirt" etc.) and the best
  // available picture of the build -- see app/api/build/[id]/route.ts.
  displayName?: string;
  thumbnailUrl?: string | null;
  previews?: SideView[];
  price:
    | { mode: "standard"; unit: number; total: number; currency: string }
    | { mode: "custom" | "bulk"; unit: null; total: null; currency: string; message: string };
  // Tax/shipping-inclusive breakdown plus the payment-currency conversion,
  // computed server-side by the same helper createCheckoutOrder uses. Null
  // when the build isn't priceable or the store's exchange rate is
  // unconfigured -- render price.message / a fallback rather than a total.
  totals: {
    subtotalUsdCents: number;
    taxUsdCents: number;
    shippingUsdCents: number;
    totalUsdCents: number;
    paymentCurrency: string;
    subtotalPaymentCents: number;
    totalPaymentCents: number;
    exchangeRate: number;
  } | null;
  walletEnabled?: boolean;
  delivery?: DeliveryEstimate;
};

type SideView = { label: string; url: string };

// The pictures inside one summary thumbnail box: front and back side by side when the design has both.
function Thumbs({ views, fallback, alt }: { views?: SideView[]; fallback?: string | null; alt: string }) {
  const list = views?.length ? views : fallback ? [{ label: "Front", url: fallback }] : [];
  return (
    <>
      {list.map((view) => (
        // eslint-disable-next-line @next/next/no-img-element -- auth-gated API image, not optimizable
        <img key={view.label} src={view.url} alt={alt ? `${alt}: ${view.label.toLowerCase()}` : ""} title={view.label} className="h-full min-w-0 flex-1 object-contain" />
      ))}
    </>
  );
}

function money(cents: number, currency: string) {
  return formatMinorPrice(cents, currency);
}

function titleCase(value: string | null) {
  if (!value) return "-";
  return value
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

// One checkout for the whole bag (/checkout?cart=1): the lines and totals come from /api/bag/quote.
type CartItemView = {
  buildId: string;
  displayName: string;
  thumbnailUrl: string;
  previews?: SideView[];
  product: string;
  color: string;
  fabric: string;
  size: string;
  quantity: number;
  linePaymentCents: number;
};

type PaymentMethod = "CARD" | "WALLET";

// text-base (16px) below sm: iOS Safari zooms the page into any field
// whose font is under 16px when it's focused.
const inputClass =
  "mt-2 h-12 w-full rounded-none border border-black/20 bg-white px-4 text-base font-normal outline-none focus:border-black disabled:bg-black/[0.03] disabled:text-black/60 sm:text-sm";
const inputErrorClass = " border-[#b00020]";

function Done({ label, value, onEdit, locked }: { label: string; value: string; onEdit: () => void; locked: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-black/10 py-4">
      <p className="min-w-0 truncate text-base">
        <span className="mr-1" aria-hidden>✓</span>
        <strong>{label}:</strong> <span className="text-black/70">{value}</span>
      </p>
      {locked ? null : (
        <button type="button" onClick={onEdit} className="shrink-0 text-sm font-semibold underline underline-offset-4">
          Edit
        </button>
      )}
    </div>
  );
}

function Req() {
  return <span className="ml-1 font-normal text-black/60">(required)</span>;
}
function Opt() {
  return <span className="ml-1 font-normal text-black/60">(optional)</span>;
}
function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-[#b00020]">{message}</p>;
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#f5f4f0]">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-black border-t-transparent" />
        </main>
      }
    >
      <CheckoutContent />
    </Suspense>
  );
}

function CheckoutContent() {
  const searchParams = useSearchParams();
  const buildId = searchParams.get("buildId");
  const isCart = searchParams.get("cart") === "1";
  // The Studio Builder's size selector (S/M/L/XL) has no field on
  // BuildDraft to persist to (see WishlistItem.size / BespokeRequest.size in
  // prisma/schema.prisma -- size is only ever snapshotted at the point of a
  // real action, not stored on the in-progress draft), so it's forwarded
  // here via the checkout redirect instead. createCheckoutOrder validates
  // it and otherwise defaults to "M".
  const sizeParam = searchParams.get("size");
  const size = sizeParam && ["S", "M", "L", "XL"].includes(sizeParam) ? sizeParam : "M";
  const { data: session, status } = useSession();

  const [quote, setQuote] = useState<BuildQuote | null>(null);
  const [cartItems, setCartItems] = useState<CartItemView[] | null>(null);
  // Set when the total changed after this page was shown: the order is NOT created until the customer confirms
  // the new total (by pressing the button again, which now carries the refreshed total).
  const [priceNotice, setPriceNotice] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  // Set when another payment for the same design is already open: the customer is pointed at that order.
  const [competingOrder, setCompetingOrder] = useState<{ id: string; number: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [phoneCountry, setPhoneCountry] = useState(DEFAULT_COUNTRY_CODE);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [addressCountry, setAddressCountry] = useState(DEFAULT_COUNTRY_CODE);
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [addressCity, setAddressCity] = useState("");
  const [addressRegion, setAddressRegion] = useState("");
  const [addressPostalCode, setAddressPostalCode] = useState("");
  // Fix List 5.5c: Address line 2 and Company sit behind "+ Add apartment or company".
  const [showExtraAddress, setShowExtraAddress] = useState(false);
  const [company, setCompany] = useState("");
  // Fix List 5.5g: one tick box; a billing address is only asked for when it differs.
  const [billingSame, setBillingSame] = useState(true);
  const [billingCountry, setBillingCountry] = useState(DEFAULT_COUNTRY_CODE);
  const [billingLine1, setBillingLine1] = useState("");
  const [billingCity, setBillingCity] = useState("");
  // Fix List 5.5h/5.5i: Contact -> Delivery -> Review & pay; finished steps fold into one line with Edit.
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [qtyPending, setQtyPending] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("CARD");
  // Must be ticked to pay; create-intent re-checks it server-side and
  // records when/which version the customer agreed to on the order.
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  // Set once Paymob returns a card payment URL: the hosted card form is then
  // embedded below the details form instead of navigating away, so checkout
  // stays one continuous page.
  const [cardFrameUrl, setCardFrameUrl] = useState<string | null>(null);
  const [cardFrameLoaded, setCardFrameLoaded] = useState(false);

  useEffect(() => {
    if (session?.user?.email && !customerEmail) setCustomerEmail(session.user.email);
  }, [customerEmail, session?.user?.email]);

  useEffect(() => {
    if (quote && !quote.walletEnabled && method === "WALLET") setMethod("CARD");
  }, [method, quote]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!buildId && !isCart) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        if (isCart) {
          const response = await fetch("/api/bag/quote", { cache: "no-store" });
          const data = await response.json();
          if (!response.ok) throw new Error(data?.error ?? "Could not load your bag.");
          const items: CartItemView[] = data.items ?? [];
          if (!cancelled) {
            setCartItems(items);
            // The rest of the page works on a BuildQuote: present the bag as one standard-priced purchase.
            setQuote({
              build: { id: "bag", name: "Your bag", draft: { product: null, color: null, fabric: null, quantity: items.reduce((n, item) => n + item.quantity, 0) } },
              displayName: `${items.length} item${items.length === 1 ? "" : "s"}`,
              thumbnailUrl: items[0]?.thumbnailUrl ?? null,
              previews: items[0]?.previews,
              price: { mode: "standard", unit: 0, total: 0, currency: "USD" },
              totals: data.totals,
              walletEnabled: Boolean(data.walletEnabled),
              delivery: data.delivery,
            });
          }
        } else {
          const response = await fetch(`/api/build/${encodeURIComponent(buildId as string)}`, { cache: "no-store" });
          const data = await response.json();
          if (!response.ok) throw new Error(data?.error ?? "Could not load this build.");
          if (!cancelled) setQuote(data);
        }
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load checkout.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [buildId, isCart, reloadToken]);

  function fieldsFor(target: 1 | 2): Record<string, string> {
    const errors: Record<string, string> = {};
    if (target === 1) {
      if (!customerName.trim()) errors.name = "Please enter your full name.";
      if (!customerEmail.trim()) errors.email = "Please enter your email.";
      else if (!/^\S+@\S+\.\S+$/.test(customerEmail.trim())) errors.email = "Please enter a valid email.";
      if (!phoneNumber.trim()) errors.phone = "Please enter your phone number.";
      else if (phoneNumber.replace(/\D/g, "").length < 7) errors.phone = "Please enter a valid phone number.";
    } else {
      if (!addressLine1.trim()) errors.line1 = "Please enter your street address.";
      if (!addressCity.trim()) errors.city = "Please enter your city.";
      if (!billingSame) {
        if (!billingLine1.trim()) errors.billingLine1 = "Please enter the billing street address.";
        if (!billingCity.trim()) errors.billingCity = "Please enter the billing city.";
      }
    }
    return errors;
  }

  function continueFrom(current: 1 | 2) {
    const errors = fieldsFor(current);
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      // Phones: bring the first problem into view, right where its message is.
      const first = Object.keys(errors)[0];
      window.setTimeout(() => document.getElementById(`checkout-${first}`)?.focus(), 0);
      return;
    }
    setStep(current === 1 ? 2 : 3);
  }

  async function changeQuantity(itemBuildId: string, next: number) {
    if (next < 1 || qtyPending) return;
    setQtyPending(itemBuildId);
    setError(null);
    try {
      const result = await actionSetDesignQuantity(itemBuildId, next);
      if (!result.ok) setError(result.error);
      // The order (if one was started) was priced for the old quantity: start a fresh one.
      setOrderId(null);
      setCardFrameUrl(null);
      setReloadToken((token) => token + 1);
    } finally {
      setQtyPending(null);
    }
  }

  function changeAddressCountry(code: string) {
    setAddressCountry(code);
    // Most customers' phone number shares the delivery country -- follow it
    // until they've started typing a number.
    if (!phoneNumber) setPhoneCountry(code);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote || quote.price.mode !== "standard" || (!buildId && !isCart)) return;
    // No account needed (Fix List 5.5a): a guest pays too; an account is offered after the order.
    if (step !== 3) return;

    setSubmitting(true);
    setError(null);
    setPriceNotice(null);
    setCompetingOrder(null);

    try {
      // Reuse the order created by a previous attempt (if any) instead of
      // creating a new one on every retry - the server only creates a fresh
      // order when no orderId is provided.
      const response = await fetch("/api/payments/paymob/create-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: orderId ?? undefined,
          acceptTerms,
          // The total this page is showing: the server creates the order only if it is still exactly this amount.
          expectedTotalCents: quote.totals?.totalPaymentCents,
          ...(isCart ? { cart: true } : { buildId, size }),
          method,
          customer: {
            name: customerName,
            email: customerEmail,
            phone: composeInternationalPhone(findCountry(phoneCountry)?.dial ?? "", phoneNumber),
          },
          shippingAddress: {
            country: addressCountry,
            line1: addressLine1,
            line2: addressLine2,
            city: addressCity,
            region: addressRegion,
            postalCode: addressPostalCode,
          },
          company,
          billingSameAsShipping: billingSame,
          ...(billingSame ? {} : { billingAddress: { country: billingCountry, line1: billingLine1, line2: "", city: billingCity, region: "", postalCode: "" } }),
        }),
      });
      const data = await response.json().catch(() => null);

      if (typeof data?.orderId === "string") setOrderId(data.orderId);

      if (response.status === 409 && data?.code === "PRICE_CHANGED") {
        const currency = String(data.currency ?? quote.totals?.paymentCurrency ?? "EGP");
        setPriceNotice(
          `The total for your order changed from ${money(Number(data.approvedTotalCents), currency)} to ${money(Number(data.currentTotalCents), currency)}. We've updated this page. Please review it and press the button again to confirm the new total.`,
        );
        setReloadToken((token) => token + 1);
        setSubmitting(false);
        return;
      }

      if (response.ok && data?.paymentUrl) {
        if (method === "CARD" && !data.redirect) {
          setCardFrameLoaded(false);
          setCardFrameUrl(data.paymentUrl);
          setSubmitting(false);
          return;
        }
        // Wallet payments have no embeddable form -- Paymob hands back a
        // redirect to the wallet provider. Leave submitting=true through
        // the navigation so the button doesn't flash usable again.
        window.location.assign(data.paymentUrl);
        return;
      }

      // A stale/terminal order (already paid, or its currency gone stale
      // relative to current settings - create-intent's own 409 checks)
      // can never succeed by resubmitting the SAME orderId, so drop it for
      // a fresh attempt next time. Excludes PAYMENT_ALREADY_IN_PROGRESS,
      // which is also a 409 but means a sibling request (double click, a
      // second tab) is already mid-flight for this exact order - clearing
      // orderId there would abandon it and risk creating a second,
      // duplicate order instead of waiting for/reusing the first.
      if (response.status === 409 && data?.code !== "PAYMENT_ALREADY_IN_PROGRESS") {
        setOrderId(null);
      }

      if (data?.code === "ORDER_COMPETING_PAYMENT" && typeof data.existingOrderId === "string") {
        setCompetingOrder({ id: data.existingOrderId, number: String(data.existingOrderNumber ?? "") });
      }
      setSubmitting(false);
      setError(data?.error ?? "Could not start payment.");
    } catch {
      // fetch() itself rejected (offline, DNS failure, connection reset) -
      // as opposed to the API responding with an HTTP error, handled above.
      setSubmitting(false);
      setError("Could not reach the payment service. Check your connection and try again.");
    }
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f4f0]">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-black border-t-transparent" />
      </main>
    );
  }

  if ((!buildId && !isCart) || !quote) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f4f0] px-4">
        <section className="w-full max-w-md bg-white p-7 text-center shadow-sm">
          <h1 className="ui-page-title font-semibold">Checkout unavailable</h1>
          <p className="mt-2 text-sm text-black/60">{error ?? "No build was selected."}</p>
          <a href="/studio" className="mt-6 inline-flex bg-black px-5 py-3 text-sm font-semibold text-white">
            Back to Studio
          </a>
        </section>
      </main>
    );
  }

  const draft = quote.build.draft;
  const totals = quote.totals;
  // No totals means the store's exchange rate is unconfigured, which createCheckoutOrder rejects anyway.
  const canPay = quote.price.mode === "standard" && totals != null;
  const detailsLocked = cardFrameUrl != null;
  const selectedPhoneCountry = findCountry(phoneCountry);
  const productName = quote.displayName ?? quote.build.name ?? "T-shirt";
  const currency = totals?.paymentCurrency ?? "EGP";
  const deliveryText = quote.delivery ? deliveryRangeText(quote.delivery) : null;

  let breakdown: { subtotal: number; shipping: number; tax: number; total: number } | null = null;
  if (totals) {
    const shipping = Math.round((totals.shippingUsdCents * totals.exchangeRate) / 100) * 100;
    const tax = totals.taxUsdCents > 0 ? totals.totalPaymentCents - totals.subtotalPaymentCents - shipping : 0;
    breakdown = {
      subtotal: totals.subtotalPaymentCents,
      shipping: totals.taxUsdCents > 0 ? shipping : totals.totalPaymentCents - totals.subtotalPaymentCents,
      tax,
      total: totals.totalPaymentCents,
    };
  }

  // Every line being bought, in one shape (a bag, or a single Buy Now design).
  const lines = cartItems
    ? cartItems.map((item) => ({
        key: item.buildId,
        buildId: item.buildId,
        name: item.displayName,
        detail: `${titleCase(item.product)}, ${titleCase(item.fabric)}, ${titleCase(item.color)}, ${item.size}`,
        quantity: item.quantity,
        price: money(item.linePaymentCents, currency),
        previews: item.previews,
        thumb: item.thumbnailUrl,
        custom: item.product === "CUSTOM",
      }))
    : [
        {
          key: quote.build.id,
          buildId: quote.build.id,
          name: productName,
          detail: `${titleCase(draft.product)}, ${titleCase(draft.fabric)}, ${titleCase(draft.color)}, ${size}`,
          quantity: draft.quantity,
          price: breakdown ? money(breakdown.subtotal, currency) : "",
          previews: quote.previews,
          thumb: quote.thumbnailUrl ?? null,
          custom: draft.product === "CUSTOM",
        },
      ];

  const addressSummary = [addressLine1, addressLine2, addressCity, findCountry(addressCountry)?.name].filter(Boolean).join(", ");
  const errorProps = (key: string) => ({
    id: `checkout-${key}`,
    "aria-invalid": fieldErrors[key] ? true : undefined,
    "aria-describedby": fieldErrors[key] ? `checkout-${key}-error` : undefined,
  });

  const payLabel = submitting
    ? "Preparing secure payment…"
    : breakdown
      ? `Pay ${money(breakdown.total, currency)}`
      : "Pay";

  // The one primary action for the current step (also the sticky phone button).
  const primary =
    step === 1
      ? { label: "Continue to delivery", onClick: () => continueFrom(1), type: "button" as const, disabled: false }
      : step === 2
        ? { label: "Review order", onClick: () => continueFrom(2), type: "button" as const, disabled: false }
        : { label: payLabel, onClick: undefined, type: "submit" as const, disabled: !canPay || !acceptTerms || submitting || status === "loading" };


  return (
    <main className="min-h-screen bg-[#f5f4f0] px-3 pb-28 pt-16 text-black sm:px-4 sm:py-10">
      <div className="mx-auto grid max-w-6xl gap-5 sm:gap-7 lg:grid-cols-[1fr_380px]">
        <section className="min-w-0 bg-white p-5 shadow-sm sm:p-8">
          <h1 className="ui-page-title font-semibold">Checkout</h1>
          {status !== "authenticated" ? (
            <p className="mt-2 text-sm text-black/60">No account needed. You can create one after your order.</p>
          ) : null}

          <form id="checkout-form" onSubmit={submit} className="mt-6" noValidate>
            {/* Step 1: Contact */}
            {step > 1 ? (
              <Done label="Contact" value={customerEmail} onEdit={() => setStep(1)} locked={detailsLocked} />
            ) : (
              <fieldset disabled={detailsLocked} className="min-w-0 space-y-4 border-b border-black/10 pb-6">
                <legend className="mb-2 text-lg font-semibold">1. Contact</legend>
                <label className="block text-sm font-medium" htmlFor="checkout-name">
                  Full name<Req />
                  <input {...errorProps("name")} value={customerName} onChange={(e) => setCustomerName(e.target.value)} autoComplete="name" className={inputClass + (fieldErrors.name ? inputErrorClass : "")} />
                </label>
                <FieldError id="checkout-name" message={fieldErrors.name} />
                <label className="block text-sm font-medium" htmlFor="checkout-email">
                  Email<Req />
                  <input {...errorProps("email")} value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} type="email" autoComplete="email" className={inputClass + (fieldErrors.email ? inputErrorClass : "")} />
                </label>
                <FieldError id="checkout-email" message={fieldErrors.email} />
                <div className="block text-sm font-medium">
                  <label htmlFor="checkout-phone">Phone<Req /></label>
                  <div className={`mt-2 flex h-12 overflow-hidden border focus-within:border-black ${fieldErrors.phone ? "border-[#b00020]" : "border-black/20"}`}>
                    <div className="relative flex shrink-0 items-center gap-1.5 border-r border-black/10 bg-black/[0.02] pl-3 pr-2 font-normal">
                      <span aria-hidden>{countryFlag(phoneCountry)}</span>
                      <span aria-hidden>+{selectedPhoneCountry?.dial}</span>
                      <select
                        aria-label="Phone country code"
                        value={phoneCountry}
                        onChange={(e) => setPhoneCountry(e.target.value)}
                        autoComplete="tel-country-code"
                        className="absolute inset-0 cursor-pointer text-base opacity-0"
                      >
                        {COUNTRIES.map((country) => (
                          <option key={country.code} value={country.code}>
                            {country.name} (+{country.dial})
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      {...errorProps("phone")}
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      className="min-w-0 flex-1 bg-white px-3 text-base font-normal outline-none sm:text-sm"
                    />
                  </div>
                  <p className="mt-1.5 text-sm font-normal text-black/60">We only use this to call about delivery. We never share it.</p>
                  <FieldError id="checkout-phone" message={fieldErrors.phone} />
                </div>
              </fieldset>
            )}

            {/* Step 2: Delivery */}
            {step > 2 ? (
              <Done label="Delivery" value={`${addressCity || addressSummary}${deliveryText ? `, ${deliveryText.replace(/^Arrives /, "")}` : ""}`} onEdit={() => setStep(2)} locked={detailsLocked} />
            ) : step === 2 ? (
              <fieldset disabled={detailsLocked} className="min-w-0 space-y-4 border-b border-black/10 py-6">
                <legend className="mb-2 text-lg font-semibold">2. Delivery</legend>
                <label className="block text-sm font-medium">
                  Country<Req />
                  <select value={addressCountry} onChange={(e) => changeAddressCountry(e.target.value)} autoComplete="country" className={`${inputClass} tgfm-select`}>
                    {COUNTRIES.map((country) => (
                      <option key={country.code} value={country.code}>
                        {countryFlag(country.code)} {country.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-medium" htmlFor="checkout-line1">
                  Street address<Req />
                  <input {...errorProps("line1")} value={addressLine1} onChange={(e) => setAddressLine1(e.target.value)} autoComplete="address-line1" placeholder="Street and building number" className={inputClass + (fieldErrors.line1 ? inputErrorClass : "")} />
                </label>
                <FieldError id="checkout-line1" message={fieldErrors.line1} />
                {showExtraAddress || addressLine2 || company ? (
                  <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
                    <label className="block text-sm font-medium">
                      Address line 2<Opt />
                      <input value={addressLine2} onChange={(e) => setAddressLine2(e.target.value)} autoComplete="address-line2" placeholder="Apartment, floor, etc." className={inputClass} />
                    </label>
                    <label className="block text-sm font-medium">
                      Company<Opt />
                      <input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" className={inputClass} />
                    </label>
                  </div>
                ) : (
                  <button type="button" onClick={() => setShowExtraAddress(true)} className="text-sm font-semibold underline underline-offset-4">
                    + Add apartment or company
                  </button>
                )}
                <div className="grid gap-4 sm:grid-cols-3 [&>*]:min-w-0">
                  <div>
                    <label className="block text-sm font-medium" htmlFor="checkout-city">
                      City<Req />
                      <input {...errorProps("city")} value={addressCity} onChange={(e) => setAddressCity(e.target.value)} autoComplete="address-level2" className={inputClass + (fieldErrors.city ? inputErrorClass : "")} />
                    </label>
                    <FieldError id="checkout-city" message={fieldErrors.city} />
                  </div>
                  <label className="block text-sm font-medium">
                    State / region<Opt />
                    <input value={addressRegion} onChange={(e) => setAddressRegion(e.target.value)} autoComplete="address-level1" className={inputClass} />
                  </label>
                  <label className="block text-sm font-medium">
                    Postal code<Opt />
                    <input value={addressPostalCode} onChange={(e) => setAddressPostalCode(e.target.value)} autoComplete="postal-code" className={inputClass} />
                  </label>
                </div>

                {deliveryText ? <p className="bg-[#f5f4f0] px-4 py-3 text-base font-semibold">{deliveryText}</p> : null}

                <label className="flex min-h-12 items-center gap-3 text-base">
                  <input type="checkbox" checked={billingSame} onChange={(e) => setBillingSame(e.target.checked)} className="h-5 w-5 shrink-0 accent-black" />
                  Billing is the same as delivery
                </label>
                {billingSame ? null : (
                  <div className="space-y-4 border-l-2 border-black/10 pl-4">
                    <label className="block text-sm font-medium">
                      Billing country<Req />
                      <select value={billingCountry} onChange={(e) => setBillingCountry(e.target.value)} autoComplete="billing country" className={`${inputClass} tgfm-select`}>
                        {COUNTRIES.map((country) => (
                          <option key={country.code} value={country.code}>
                            {countryFlag(country.code)} {country.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-medium" htmlFor="checkout-billingLine1">
                      Billing street address<Req />
                      <input {...errorProps("billingLine1")} value={billingLine1} onChange={(e) => setBillingLine1(e.target.value)} autoComplete="billing address-line1" className={inputClass + (fieldErrors.billingLine1 ? inputErrorClass : "")} />
                    </label>
                    <FieldError id="checkout-billingLine1" message={fieldErrors.billingLine1} />
                    <label className="block text-sm font-medium" htmlFor="checkout-billingCity">
                      Billing city<Req />
                      <input {...errorProps("billingCity")} value={billingCity} onChange={(e) => setBillingCity(e.target.value)} autoComplete="billing address-level2" className={inputClass + (fieldErrors.billingCity ? inputErrorClass : "")} />
                    </label>
                    <FieldError id="checkout-billingCity" message={fieldErrors.billingCity} />
                  </div>
                )}
              </fieldset>
            ) : (
              <p className="border-b border-black/10 py-4 text-base text-black/50">2. Delivery</p>
            )}

            {/* Step 3: Review & pay */}
            {step === 3 ? (
              <div className="space-y-5 py-6">
                <h2 className="text-lg font-semibold">3. Review and pay</h2>
                <ul className="divide-y divide-black/10 border-y border-black/10" aria-label="Items in your order">
                  {lines.map((line) => (
                    <li key={line.key} className="flex items-center gap-3 py-3">
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden bg-[#f5f4f0]">
                        <Thumbs views={line.previews} fallback={line.thumb} alt="" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-semibold leading-tight">{line.name}</p>
                        <p className="text-sm text-black/60">{line.detail}</p>
                        {line.custom || detailsLocked ? (
                          <p className="mt-1 text-sm">Qty {line.quantity}</p>
                        ) : (
                          <div className="mt-2 inline-flex items-center border border-black/20" role="group" aria-label={`Quantity for ${line.name}`}>
                            <button type="button" aria-label="One fewer" disabled={line.quantity <= 1 || qtyPending != null} onClick={() => changeQuantity(line.buildId, line.quantity - 1)} className="h-11 w-11 text-lg disabled:opacity-30">−</button>
                            <span className="min-w-10 text-center text-base" aria-live="polite">{qtyPending === line.buildId ? "…" : line.quantity}</span>
                            <button type="button" aria-label="One more" disabled={qtyPending != null} onClick={() => changeQuantity(line.buildId, line.quantity + 1)} className="h-11 w-11 text-lg disabled:opacity-30">+</button>
                          </div>
                        )}
                      </div>
                      <p className="shrink-0 text-base font-semibold">{line.price}</p>
                    </li>
                  ))}
                </ul>
                <dl className="space-y-2 text-base">
                  <div className="flex justify-between gap-4"><dt className="text-black/60">Deliver to</dt><dd className="text-right">{customerName}, {addressSummary}</dd></div>
                  {deliveryText ? <div className="flex justify-between gap-4"><dt className="text-black/60">Delivery</dt><dd>{deliveryText}</dd></div> : null}
                  {breakdown ? (
                    <div className="flex justify-between gap-4 border-t border-black/10 pt-3 text-lg font-semibold"><dt>Total</dt><dd>{money(breakdown.total, currency)}</dd></div>
                  ) : null}
                </dl>

                {quote.walletEnabled && !detailsLocked ? (
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-black/60">Pay with</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(["CARD", "WALLET"] as const).map((item) => (
                        <label key={item} className={`flex min-h-12 cursor-pointer items-center gap-3 border p-4 text-sm font-semibold ${method === item ? "border-black bg-black text-white" : "border-black/20 bg-white"}`}>
                          <input type="radio" name="paymentMethod" value={item} checked={method === item} onChange={() => setMethod(item)} />
                          {item === "CARD" ? "Card" : "Mobile wallet"}
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}

                {detailsLocked ? null : (
                  <label className="flex items-start gap-3 text-sm leading-6 text-black/70">
                    <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-black" />
                    <span>
                      I agree to the{" "}
                      <a href="/legal/terms" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">Terms of Service</a>
                      {" "}and{" "}
                      <a href="/legal/refunds" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">Refund &amp; Returns Policy</a>
                      , and understand my order is made to order. See also the{" "}
                      <a href="/legal/privacy" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">Privacy Policy</a>.
                    </span>
                  </label>
                )}
              </div>
            ) : (
              <p className="py-4 text-base text-black/50">3. Review and pay</p>
            )}

            <div className="space-y-4">
              {quote.price.mode !== "standard" ? <div className="bg-amber-50 p-4 text-sm text-amber-800">{quote.price.message}</div> : null}
              {priceNotice ? <div role="alert" className="bg-amber-50 p-4 text-sm text-amber-900">{priceNotice}</div> : null}
              {error ? (
                <div role="alert" className="bg-red-50 p-4 text-sm text-red-700">
                  {error}
                  {competingOrder ? <a href={`/orders/${competingOrder.id}`} className="mt-2 block font-semibold underline">Open order {competingOrder.number}</a> : null}
                </div>
              ) : null}
              {detailsLocked ? null : (
                <button type={primary.type} onClick={primary.onClick} disabled={primary.disabled} className="hidden h-14 w-full bg-black text-base font-semibold uppercase tracking-wide text-white disabled:cursor-not-allowed disabled:opacity-50 sm:block">
                  {primary.label}
                </button>
              )}
            </div>
          </form>

          {cardFrameUrl ? (
            <div className="mt-8 border-t border-black/10 pt-8">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-black/60">Card details</h2>
                <button type="button" onClick={() => setCardFrameUrl(null)} className="text-sm font-semibold underline underline-offset-4">
                  Edit details
                </button>
              </div>
              <div className="relative mt-4 overflow-hidden border border-black/10 bg-white">
                {cardFrameLoaded ? null : (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="h-8 w-8 animate-spin rounded-full border-2 border-black border-t-transparent" />
                  </div>
                )}
                <iframe key={cardFrameUrl} src={cardFrameUrl} title="Secure card payment" onLoad={() => setCardFrameLoaded(true)} allow="payment" className="block h-[680px] w-full" />
              </div>
              <p className="mt-3 text-xs text-black/60">Card details are entered on Paymob&apos;s secure form and never touch our servers.</p>
            </div>
          ) : null}
        </section>

        <aside className="h-fit bg-white p-6 shadow-sm lg:sticky lg:top-6">
          <p className="text-lg font-semibold">Order summary</p>
          <ul className="mt-4 space-y-3" aria-label="Order summary items">
            {lines.map((line) => (
              <li key={line.key} className="flex items-center gap-3">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden bg-[#f5f4f0]">
                  <Thumbs views={line.previews} fallback={line.thumb} alt={line.name} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-tight">{line.name}</p>
                  <p className="text-xs text-black/60">{line.detail} · Qty {line.quantity}</p>
                </div>
                <p className="shrink-0 text-sm font-semibold">{line.price}</p>
              </li>
            ))}
          </ul>
          <div className="mt-5 space-y-2 border-t border-black/10 pt-5 text-sm">
            {breakdown ? (
              <>
                <div className="flex justify-between gap-4"><span className="text-black/60">Subtotal</span><span>{money(breakdown.subtotal, currency)}</span></div>
                {breakdown.tax > 0 ? <div className="flex justify-between gap-4"><span className="text-black/60">Tax</span><span>{money(breakdown.tax, currency)}</span></div> : null}
                <div className="flex justify-between gap-4"><span className="text-black/60">Shipping</span><span>{breakdown.shipping > 0 ? money(breakdown.shipping, currency) : "Free"}</span></div>
                {deliveryText ? <div className="flex justify-between gap-4"><span className="text-black/60">Delivery</span><span>{deliveryText.replace(/^Arrives /, "")}</span></div> : null}
                <div className="flex justify-between border-t border-black/10 pt-3 text-lg font-semibold"><span>Total</span><span>{money(breakdown.total, currency)}</span></div>
              </>
            ) : (
              <div className="flex justify-between text-lg font-semibold">
                <span>Total</span>
                <span>{quote.price.mode === "standard" ? "Unavailable right now" : quote.price.message}</span>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Phones: the step's main button stays at the bottom of the screen (Fix List 5.5j). */}
      {detailsLocked ? null : (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-black/10 bg-white p-3 sm:hidden">
          <button
            type={primary.type}
            form={primary.type === "submit" ? "checkout-form" : undefined}
            onClick={primary.onClick}
            disabled={primary.disabled}
            className="h-14 w-full bg-black text-base font-semibold uppercase tracking-wide text-white disabled:opacity-50"
          >
            {primary.label}
          </button>
        </div>
      )}
    </main>
  );
}
