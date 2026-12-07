import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PaymentStatus, Role } from "@prisma/client";
import { getUserId } from "src/studio/authz"; // database-backed: a blocked user is signed out
import { isAdminSession } from "src/lib/admin/auth";
import { prisma } from "src/lib/prisma";
import { duplicateReviewIdsFor } from "src/lib/orders/duplicate-review-db";
import SuccessStatusWatcher from "./SuccessStatusWatcher";

export default async function SuccessPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const userId = await getUserId();
  if (!userId) redirect(`/login?callbackUrl=${encodeURIComponent(`/orders/${orderId}/success`)}`);

  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order || (order.userId !== userId && !(await isAdminSession()))) notFound();
  if (order.paymentStatus !== PaymentStatus.PAID) redirect(`/orders/${order.id}`);
  const items = await prisma.orderItem.findMany({ where: { orderId: order.id }, select: { preview: true } });
  const underReview = (await duplicateReviewIdsFor(order.userId, [{ ...order, items }])).has(order.id);
  // Fix List 5.5a: a guest (shopper row with no email) is offered an account; signing up moves this order onto it.
  const owner = order.userId ? await prisma.user.findUnique({ where: { id: order.userId }, select: { email: true } }) : null;
  const isGuest = !!owner && order.userId === userId && !owner.email;

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f3f1ed] px-4 text-black">
      <SuccessStatusWatcher orderId={order.id} initialUnderReview={underReview} initialOrderStatus={order.status} />
      <div className="w-full max-w-lg rounded-[32px] bg-white p-9 text-center shadow-[0_24px_90px_rgba(0,0,0,.1)]">
        {underReview ? (
          <>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-2xl text-amber-700">!</div>
            <p className="mt-6 text-xs font-semibold uppercase tracking-[.18em] text-black/60">Under review</p>
            <h1 className="mt-2 ui-page-title font-semibold">Payment received — under review</h1>
            <p className="mt-3 text-base leading-6 text-black/60">
              We&apos;ve received your payment for {order.orderNumber}. Because this design was also paid for on another order, our team is
              reviewing it before production starts. We&apos;ll contact you if we need anything from you.
            </p>
          </>
        ) : (
          <>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">
              ✓
            </div>
            <p className="mt-6 text-xs font-semibold uppercase tracking-[.18em] text-black/60">Payment confirmed</p>
            <h1 className="mt-2 ui-page-title font-semibold">Payment successful</h1>
            <p className="mt-3 text-base leading-6 text-black/60">
              Your payment for {order.orderNumber} has been securely confirmed. We will begin preparing your order.
            </p>
          </>
        )}
        {isGuest ? (
          <div className="mt-7 border border-black/15 p-5 text-left">
            <p className="text-base font-semibold">Save your order — create an account</p>
            <p className="mt-1 text-sm text-black/60">Track this order and keep your designs. It takes a few seconds.</p>
            <Link
              href={`/register?callbackUrl=${encodeURIComponent(`/orders/${order.id}`)}`}
              className="mt-4 flex h-12 items-center justify-center bg-black text-sm font-semibold text-white"
            >
              Create account
            </Link>
          </div>
        ) : null}
        <div className="mt-7 grid gap-3 sm:grid-cols-2">
          <Link href={`/orders/${order.id}`} className="rounded-xl bg-black px-5 py-3 text-sm font-semibold text-white">
            View order
          </Link>
          <a href="/studio" className="rounded-xl border border-black px-5 py-3 text-sm font-semibold">
            Back to Studio
          </a>
        </div>
      </div>
    </main>
  );
}
