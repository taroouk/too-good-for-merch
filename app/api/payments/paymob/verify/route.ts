import { PaymentStatus, Role } from "@prisma/client";
import { NextResponse } from "next/server";
import { getUserId } from "src/studio/authz"; // the signed-in customer or a guest shopper (guest checkout)
import { isAdminSession } from "src/lib/admin/auth";
import { prisma } from "src/lib/prisma";
import { duplicateReviewIdsFor } from "src/lib/orders/duplicate-review-db";

export const dynamic = "force-dynamic";

async function statusResponse(orderId: string) {
  const viewerId = await getUserId();
  if (!viewerId && !(await isAdminSession())) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      userId: true,
      orderNumber: true,
      paymentStatus: true,
      status: true,
      totalCents: true,
      currency: true,
      buildId: true,
      createdAt: true,
      paidAt: true,
      items: { select: { preview: true } },
    },
  });
  if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  if ((!viewerId || order.userId !== viewerId) && !(await isAdminSession())) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  return NextResponse.json({
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentStatus: order.paymentStatus,
    orderStatus: order.status,
    totalCents: order.totalCents,
    currency: order.currency,
    confirmed: order.paymentStatus === PaymentStatus.PAID,
    // Read-only: a paid order held for review because the same design was also paid on another order.
    underReview: (await duplicateReviewIdsFor(order.userId, [order])).has(order.id),
  });
}

// Paymob's response callback lands here. Card payments are now embedded
// in an <iframe> on /checkout, so this response usually renders INSIDE that
// frame -- a plain 302 would load the order page within the small payment
// box. Instead, navigate the top-level window (a no-op difference when the
// callback arrives un-framed, e.g. wallet redirects). next.config.ts allows
// this one path to be framed by our own origin.
function topLevelRedirect(destination: string) {
  const target = JSON.stringify(destination);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Redirecting…</title></head><body style="font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;color:#555"><p><a href=${target} target="_top">Continue</a></p><script>(window.top||window).location.replace(${target});</script></body></html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (typeof body?.orderId !== "string") {
    return NextResponse.json({ error: "Order ID is required." }, { status: 400 });
  }
  return statusResponse(body.orderId);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const orderId = url.searchParams.get("orderId");
  if (orderId) return statusResponse(orderId);

  const remoteOrderId = url.searchParams.get("order") ?? url.searchParams.get("order_id");
  if (!remoteOrderId) return NextResponse.json({ error: "Order reference is required." }, { status: 400 });

  // The Paymob order number is not a secret (it is a small sequential integer), so this endpoint must not turn it into an internal order
  // id or a payment state for just anyone: the specific destination is only revealed to the order's own customer (their session is
  // present: this is their browser coming back). Everyone else lands on the generic list, which asks them to sign in.
  const viewerId = await getUserId();
  const order = await prisma.order.findFirst({
    where: { paymobOrderId: remoteOrderId },
    select: { id: true, userId: true, paymentStatus: true },
  });
  if (!order || !viewerId || order.userId !== viewerId) return topLevelRedirect("/orders");

  const destination =
    order.paymentStatus === PaymentStatus.PAID
      ? `/orders/${order.id}/success`
      : order.paymentStatus === PaymentStatus.FAILED
        ? `/orders/${order.id}/failed`
        : `/orders/${order.id}`;
  return topLevelRedirect(destination);
}
