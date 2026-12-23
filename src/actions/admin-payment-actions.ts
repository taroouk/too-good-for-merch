"use server";

import { OrderStatus, PaymentAttemptStatus, PaymentStatus, Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "src/lib/admin/auth";
import { AdminActionError, formString, runAdminAction } from "src/lib/admin/action";
import { confirmationMatches, markPaidBlocker, parseRefundAmount, reasonProblem, refundBlocker } from "src/lib/admin/payment-rules";
import { prisma } from "src/lib/prisma";
import { sendOrderConfirmationEmail } from "src/lib/notify/order";
import { removePaidBagItem } from "src/lib/bag-server";
import { PaymobError, refundPaymobTransaction } from "src/lib/payments/paymob";

function revalidateOrder(id: string) {
  revalidatePath("/admin");
  revalidatePath("/admin/orders");
  revalidatePath("/admin/payments");
  revalidatePath(`/admin/orders/${id}`);
  revalidatePath(`/orders/${id}`);
}

// Records money that arrived outside Paymob's webhook (bank transfer, cash,
// or a webhook that never landed). Never touches Paymob.
export async function markOrderPaidManuallyAction(formData: FormData) {
  const admin = await requireAdmin();
  const id = formString(formData, "id", 100);
  return runAdminAction(`/admin/orders/${id}`, async () => {
    const reason = formString(formData, "reason", 500);
    const typed = formString(formData, "confirmOrderNumber", 60);
    const reference = formString(formData, "reference", 120);
    const order = await prisma.order.findUnique({ where: { id }, select: { id: true, orderNumber: true, paymentStatus: true, status: true, paymobTransactionId: true, totalCents: true } });
    if (!order) throw new AdminActionError("Order not found.");
    const blocker = markPaidBlocker(order);
    if (blocker) throw new AdminActionError(blocker);
    const problem = reasonProblem(reason);
    if (problem) throw new AdminActionError(problem);
    if (!confirmationMatches(typed, order.orderNumber)) throw new AdminActionError(`Type the order number (${order.orderNumber}) exactly to confirm.`);

    // Guarded update: only flips an order that is still unpaid at write
    // time, so a webhook landing a moment earlier isn't overwritten.
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.order.updateMany({
        where: { id, paymentStatus: { in: [PaymentStatus.UNPAID, PaymentStatus.PENDING, PaymentStatus.FAILED] } },
        data: { paymentStatus: PaymentStatus.PAID, paidAt: new Date(), paymentFailureReason: null, ...(order.status === OrderStatus.NEW ? { status: OrderStatus.PAID } : {}) },
      });
      if (result.count === 0) return false;
      await tx.paymentAttempt.updateMany({ where: { orderId: id, status: { in: [PaymentAttemptStatus.CREATED, PaymentAttemptStatus.PENDING] } }, data: { status: PaymentAttemptStatus.FAILED, failureReason: "Superseded by manual payment confirmation" } });
      await tx.adminNote.create({ data: { orderId: id, authorId: admin.id, body: `Marked as paid manually. Reason: ${reason}${reference ? ` (reference: ${reference})` : ""}` } });
      await tx.adminAuditLog.create({
        data: { orderId: id, adminId: admin.id, action: "ORDER_MARKED_PAID_MANUALLY", previousValue: order.paymentStatus, newValue: PaymentStatus.PAID, metadata: { reason, reference, amountCents: order.totalCents } as Prisma.InputJsonValue },
      });
      return true;
    });
    if (!updated) throw new AdminActionError("This order's payment status changed while you were confirming. Reload and check it.");
    revalidateOrder(id);
    await removePaidBagItem(id);
    const email = await sendOrderConfirmationEmail(id);
    return email.sent ? "Order marked as paid and the customer was emailed." : "Order marked as paid.";
  });
}

export async function refundOrderAction(formData: FormData) {
  const admin = await requireAdmin();
  const id = formString(formData, "id", 100);
  return runAdminAction(`/admin/orders/${id}`, async () => {
    const reason = formString(formData, "reason", 500);
    const typed = formString(formData, "confirmOrderNumber", 60);
    const order = await prisma.order.findUnique({ where: { id }, select: { id: true, orderNumber: true, paymentStatus: true, status: true, paymobTransactionId: true, totalCents: true, refundedCents: true, currency: true } });
    if (!order) throw new AdminActionError("Order not found.");
    const blocker = refundBlocker(order);
    if (blocker) throw new AdminActionError(blocker);
    const problem = reasonProblem(reason);
    if (problem) throw new AdminActionError(problem);
    if (!confirmationMatches(typed, order.orderNumber)) throw new AdminActionError(`Type the order number (${order.orderNumber}) exactly to confirm.`);

    const amount = parseRefundAmount(formString(formData, "amount", 20), order);
    if (!amount.ok) throw new AdminActionError(amount.error);
    const cents = amount.cents;
    // Only a refund of everything that is left closes the order as REFUNDED; a smaller one leaves it PAID (it can still be produced).
    const full = order.refundedCents + cents === order.totalCents;
    const label = `${(cents / 100).toFixed(2)} ${order.currency}`;

    // Claim the amount first (guarded on the amount refunded so far) so two admins
    // can't both send a refund to Paymob; undone below if Paymob refuses.
    const claimed = await prisma.order.updateMany({
      where: { id, paymentStatus: PaymentStatus.PAID, refundedCents: order.refundedCents },
      data: { refundedCents: { increment: cents }, ...(full ? { paymentStatus: PaymentStatus.REFUNDED, refundedAt: new Date() } : {}) },
    });
    if (claimed.count === 0) throw new AdminActionError("This order's payment status changed. Reload and check it.");

    let refundTransactionId: string | null = null;
    try {
      ({ refundTransactionId } = await refundPaymobTransaction(order.paymobTransactionId as string, cents));
    } catch (error) {
      await prisma.order.updateMany({
        where: { id, refundedCents: { gte: cents } },
        data: { refundedCents: { decrement: cents }, paymentStatus: PaymentStatus.PAID, refundedAt: null },
      });
      await prisma.adminAuditLog.create({ data: { orderId: id, adminId: admin.id, action: "ORDER_REFUND_FAILED", metadata: { reason, amountCents: cents, message: error instanceof Error ? error.message : "unknown" } as Prisma.InputJsonValue } });
      const detail = error instanceof PaymobError ? error.message : "Could not reach Paymob.";
      throw new AdminActionError(`Refund not sent — ${detail} The order is still marked paid. Check the Paymob dashboard (a transaction usually can only be refunded after it settles, or voided the same day).`);
    }

    await prisma.$transaction([
      prisma.adminNote.create({ data: { orderId: id, authorId: admin.id, body: `${full ? "Refunded" : "Partially refunded"} ${label} via Paymob. Reason: ${reason}` } }),
      prisma.adminAuditLog.create({
        data: { orderId: id, adminId: admin.id, action: full ? "ORDER_REFUNDED" : "ORDER_PARTIALLY_REFUNDED", previousValue: full ? PaymentStatus.PAID : null, newValue: full ? PaymentStatus.REFUNDED : label, metadata: { reason, amountCents: cents, refundedTotalCents: order.refundedCents + cents, refundTransactionId } as Prisma.InputJsonValue },
      }),
    ]);
    revalidateOrder(id);
    return `${full ? "Refund" : "Partial refund"} of ${label} sent to Paymob.`;
  });
}

export async function resendOrderConfirmationAction(formData: FormData) {
  const admin = await requireAdmin();
  const id = formString(formData, "id", 100);
  return runAdminAction(`/admin/orders/${id}`, async () => {
    const order = await prisma.order.findUnique({ where: { id }, select: { id: true, paymentStatus: true } });
    if (!order) throw new AdminActionError("Order not found.");
    if (order.paymentStatus !== PaymentStatus.PAID) throw new AdminActionError("Only paid orders have a confirmation email.");
    const result = await sendOrderConfirmationEmail(id, { force: true });
    if (!result.sent) {
      const reason = result.skipped ? result.reason : result.error;
      throw new AdminActionError(`Email not sent — ${reason}.`);
    }
    await prisma.adminAuditLog.create({ data: { orderId: id, adminId: admin.id, action: "ORDER_CONFIRMATION_RESENT" } });
    revalidateOrder(id);
    return "Confirmation email sent.";
  });
}
