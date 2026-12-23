"use server";

import { revalidatePath } from "next/cache";
import { OrderStatus } from "@prisma/client";
import { prisma } from "src/lib/prisma";
import { requireStaff } from "src/lib/admin/auth";
import { requireNoteParent } from "src/lib/admin/notes";
import { orderTransitionProblem, type OrderStatusKey } from "src/lib/orders/status-flow";
import { AdminActionError, formString, runAdminAction } from "src/lib/admin/action";
import { plainValue } from "src/lib/admin/order-state";

export async function updateOrderStatusAction(formData: FormData) {
  const admin = await requireStaff();
  const id = formString(formData, "id", 100);
  const nextStatus = formString(formData, "status", 40) as OrderStatus;
  return runAdminAction(`/admin/orders/${id}`, async () => {
    if (!id || !Object.values(OrderStatus).includes(nextStatus)) throw new AdminActionError("Invalid order status request.");
    const order = await prisma.order.findUnique({ where: { id }, select: { status: true, paymentStatus: true } });
    if (!order) throw new AdminActionError("Order not found.");
    if (nextStatus === OrderStatus.SHIPPED) throw new AdminActionError("Use \"Mark as shipped\" and enter the courier and tracking details.");
    const problem = orderTransitionProblem({ status: order.status as OrderStatusKey, paymentStatus: order.paymentStatus }, nextStatus as OrderStatusKey);
    if (problem) throw new AdminActionError(problem);
    // Guarded on what was just read, so a refund or another admin's change landing in between is never overwritten.
    const moved = await prisma.$transaction(async (tx) => {
      const result = await tx.order.updateMany({ where: { id, status: order.status, paymentStatus: order.paymentStatus }, data: { status: nextStatus } });
      if (result.count === 0) return false;
      await tx.adminAuditLog.create({ data: { orderId: id, adminId: admin.id, action: "ORDER_STATUS_CHANGED", previousValue: order.status, newValue: nextStatus } });
      return true;
    });
    if (!moved) throw new AdminActionError("This order changed while you were working on it. Reload and try again.");
    revalidatePath("/admin");
    revalidatePath("/admin/orders");
    revalidatePath(`/admin/orders/${id}`);
    revalidatePath(`/orders/${id}`);
    return `Order moved to ${plainValue(nextStatus)}.`;
  });
}

export async function addAdminNoteAction(formData: FormData) {
  const admin = await requireStaff();
  const id = formString(formData, "id", 100);
  const body = formString(formData, "body", 4000);
  return runAdminAction(`/admin/orders/${id}`, async () => {
    if (!id || !body) throw new AdminActionError("Admin note cannot be empty.");
    try {
      requireNoteParent(await prisma.order.findUnique({ where: { id }, select: { id: true } }), "Order not found.");
    } catch (error) {
      throw new AdminActionError(error instanceof Error ? error.message : "Order not found.");
    }
    await prisma.$transaction([
      prisma.adminNote.create({ data: { orderId: id, authorId: admin.id, body } }),
      prisma.adminAuditLog.create({ data: { orderId: id, adminId: admin.id, action: "ADMIN_NOTE_ADDED" } }),
    ]);
    revalidatePath(`/admin/orders/${id}`);
    return "Internal note added.";
  });
}
