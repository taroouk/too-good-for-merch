"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// Matches the `expiration: 3600` set when creating the Paymob payment key
// (see createPaymobPayment in src/lib/payments/paymob.ts) - the hosted
// payment link itself stops working after this long.
const PAYMENT_LINK_LIFETIME_MS = 60 * 60 * 1000;

export default function PaymentStatusClient({
  orderId,
  initialStatus,
  retryEnabled,
  underReview = false,
  latestAttemptAt,
}: {
  orderId: string;
  initialStatus: string;
  retryEnabled: boolean;
  // The payment arrived, but the order is held for review (the same design was also paid on another order).
  underReview?: boolean;
  latestAttemptAt: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the server says the stored consent is missing or no longer matches the current Terms / Refund revision.
  const [competing, setCompeting] = useState<{ id: string; number: string } | null>(null);
  const [needsConsent, setNeedsConsent] = useState<{ changed: boolean } | null>(null);
  const [consentTicked, setConsentTicked] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(
    () => Boolean(latestAttemptAt) && Date.now() - new Date(latestAttemptAt!).getTime() > PAYMENT_LINK_LIFETIME_MS,
  );

  useEffect(() => {
    if (status === "PAID" || status === "REFUNDED" || status === "FAILED") return;
    let stopped = false;
    const poll = async () => {
      if (latestAttemptAt && Date.now() - new Date(latestAttemptAt).getTime() > PAYMENT_LINK_LIFETIME_MS) {
        setSessionExpired(true);
      }
      const response = await fetch(`/api/payments/paymob/verify?orderId=${encodeURIComponent(orderId)}`, {
        cache: "no-store",
      });
      if (!response.ok || stopped) return;
      const data = await response.json();
      setStatus(data.paymentStatus);
      if (data.paymentStatus === "PAID") router.replace(`/orders/${orderId}/success`);
      if (data.paymentStatus === "FAILED") router.refresh();
    };
    void poll();
    const timer = window.setInterval(poll, 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [latestAttemptAt, orderId, router, status]);

  async function retry() {
    setRetrying(true);
    setError(null);
    const response = await fetch("/api/payments/paymob/create-intent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // No consent is sent unless the customer ticked the box below: the server relies on the consent stored on the
      // order only while the Terms / Refund revision is unchanged, and asks again otherwise.
      body: JSON.stringify({ orderId, method: "CARD", ...(consentTicked ? { acceptTerms: true } : {}) }),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data?.paymentUrl) window.location.assign(data.paymentUrl);
    else if (data?.code === "TERMS_NOT_ACCEPTED") {
      setNeedsConsent({ changed: Boolean(data.termsChanged) });
      setError(null);
      setRetrying(false);
    } else {
      if (data?.code === "ORDER_COMPETING_PAYMENT" && typeof data.existingOrderId === "string") setCompeting({ id: data.existingOrderId, number: String(data.existingOrderNumber ?? "") });
      setError(data?.error ?? "Could not create a new payment link.");
      setRetrying(false);
    }
  }

  const showExpired = sessionExpired && (status === "PENDING" || status === "UNPAID");
  const copy =
    status === "PAID" && underReview
      ? ["Payment received — under review", "We've received your payment. Our team is reviewing the order before production starts.", "bg-amber-50 text-amber-800"]
      : status === "PAID"
      ? ["Payment confirmed", "Your order is paid and ready for production.", "bg-emerald-50 text-emerald-800"]
      : status === "FAILED"
        ? ["Payment failed", "Paymob could not complete this payment. Your order is still safe.", "bg-red-50 text-red-800"]
        : status === "REFUNDED"
          ? ["Payment refunded", "This payment has been refunded.", "bg-blue-50 text-blue-800"]
          : showExpired
            ? [
                "Payment session expired",
                "Your secure payment link has expired. Start a new payment to complete your order.",
                "bg-amber-50 text-amber-800",
              ]
            : [
                "Waiting for confirmation",
                "We are waiting for Paymob's secure webhook. This page updates automatically.",
                "bg-amber-50 text-amber-800",
              ];

  return (
    <div className="mt-6">
      <div className={`rounded-2xl p-5 ${copy[2]}`}>
        <div className="flex items-center gap-3">
          {(status === "PENDING" || status === "UNPAID") && !showExpired ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : null}
          <strong>{copy[0]}</strong>
        </div>
        <p className="mt-2 text-sm opacity-80">{copy[1]}</p>
      </div>
      {needsConsent ? (
        <label className="mt-4 flex items-start gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          <input type="checkbox" checked={consentTicked} onChange={(event) => setConsentTicked(event.target.checked)} className="mt-1" />
          <span>
            {needsConsent.changed ? "Our Terms & Conditions or Refund & Returns Policy changed since you placed this order. " : ""}
            I agree to the <a href="/legal/terms" className="underline" target="_blank" rel="noreferrer">Terms &amp; Conditions</a> and{" "}
            <a href="/legal/refunds" className="underline" target="_blank" rel="noreferrer">Refund &amp; Returns Policy</a>, and understand my order is made to order.
          </span>
        </label>
      ) : null}
      {retryEnabled && (status === "FAILED" || status === "UNPAID" || showExpired) ? (
        <button
          onClick={retry}
          disabled={retrying || (needsConsent !== null && !consentTicked)}
          className="mt-4 h-12 w-full rounded-xl bg-black text-sm font-semibold text-white disabled:opacity-50"
        >
          {retrying ? "Creating secure link..." : "Try card payment again"}
        </button>
      ) : null}
      {error ? (
        <p className="mt-3 text-sm text-red-600">
          {error}
          {competing ? <a href={`/orders/${competing.id}`} className="mt-1 block font-semibold underline">Open order {competing.number}</a> : null}
        </p>
      ) : null}
    </div>
  );
}
