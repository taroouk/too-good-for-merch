// Fix List 7.1–7.10: operations-team access, plain order words, next steps, file links, and the delivery date range.
import assert from "node:assert/strict";
import { isAdminAccessAllowed, isStaffAccessAllowed } from "../access";
import { isOperationsPath } from "../staff-areas";
import { adminNextStep, adminOrderState, fulfilmentStepIndex, parseShortOrderNumber, plainAuditAction, plainValue, readableItemName, shortOrderNumber } from "../order-state";
import { evaluateRoleChange } from "../team";
import { fileDownloadUrl, safeFileSrc } from "../file-links";
import { addWorkingDays } from "../../delivery-estimate";
import { runSuite } from "../../../testing/test-harness";

const order = (status: string, paymentStatus: string) => ({ status: status as never, paymentStatus, orderNumber: "TGFM-X", displayNumber: 1042 });

export async function runAll() {
  return runSuite("lib/admin/operations-and-orders", {
    "operations team counts as staff but never as admin"() {
      assert.equal(isStaffAccessAllowed({ role: "OPERATIONS", blockedAt: null }), true);
      assert.equal(isAdminAccessAllowed({ role: "OPERATIONS", blockedAt: null }), false);
      assert.equal(isStaffAccessAllowed({ role: "ADMIN", blockedAt: null }), true);
    },
    "blocked staff and plain customers are not staff"() {
      assert.equal(isStaffAccessAllowed({ role: "OPERATIONS", blockedAt: new Date() }), false);
      assert.equal(isStaffAccessAllowed({ role: "USER", blockedAt: null }), false);
      assert.equal(isStaffAccessAllowed(null), false);
    },
    "operations team may open Orders, Customers, Prices and the file viewer only"() {
      for (const ok of ["/admin/orders", "/admin/orders/abc", "/admin/orders/abc/design", "/admin/users/1", "/admin/pricing", "/admin/files"]) assert.equal(isOperationsPath(ok), true, ok);
      for (const no of ["/admin", "/admin/settings", "/admin/team", "/admin/payments", "/admin/ordersX", "/admin/audit", "/admin/system", ""]) assert.equal(isOperationsPath(no), false, no);
    },
    "the last admin cannot be moved to the operations team"() {
      const base = { actorId: "a", targetId: "b", targetRole: "ADMIN", targetBlocked: false, nextRole: "OPERATIONS" as const };
      assert.ok(evaluateRoleChange({ ...base, otherActiveAdmins: 0 }));
      assert.equal(evaluateRoleChange({ ...base, otherActiveAdmins: 1 }), null);
      assert.equal(evaluateRoleChange({ ...base, targetRole: "OPERATIONS", nextRole: "USER", otherActiveAdmins: 0 }), null);
    },
    "one status word per order"() {
      assert.equal(adminOrderState(order("NEW", "UNPAID")).word, "Not paid");
      assert.equal(adminOrderState(order("PAID", "PAID")).word, "Paid");
      assert.equal(adminOrderState(order("IN_PRODUCTION", "PAID")).word, "In production");
      assert.equal(adminOrderState(order("COMPLETED", "PAID")).word, "Delivered");
      assert.equal(adminOrderState(order("CANCELLED", "PAID")).word, "Cancelled");
      assert.equal(adminOrderState(order("NEW", "FAILED")).word, "Payment failed");
    },
    "the next step follows paid -> in production -> shipped -> delivered"() {
      assert.deepEqual(adminNextStep(order("PAID", "PAID")), { kind: "status", to: "IN_PRODUCTION", label: "Start production" });
      assert.equal(adminNextStep(order("IN_PRODUCTION", "PAID"))?.kind, "ship");
      assert.deepEqual(adminNextStep(order("SHIPPED", "PAID")), { kind: "status", to: "COMPLETED", label: "Mark as delivered" });
      assert.equal(adminNextStep(order("COMPLETED", "PAID")), null);
      assert.equal(adminNextStep(order("NEW", "UNPAID")), null);
      assert.equal(fulfilmentStepIndex(order("SHIPPED", "PAID")), 2);
      assert.equal(fulfilmentStepIndex(order("NEW", "UNPAID")), -1);
    },
    "short order numbers and search"() {
      assert.equal(shortOrderNumber({ displayNumber: 1042, orderNumber: "TGFM-X" }), "#1042");
      assert.equal(shortOrderNumber({ displayNumber: null, orderNumber: "TGFM-X" }), "TGFM-X");
      assert.equal(parseShortOrderNumber("#1042"), 1042);
      assert.equal(parseShortOrderNumber("1042"), 1042);
      assert.equal(parseShortOrderNumber("TGFM-1"), null);
    },
    "plain words instead of codes"() {
      assert.equal(plainAuditAction("ORDER_STATUS_CHANGED"), "Status changed");
      assert.equal(plainAuditAction("SOMETHING_NEW"), "Something new");
      assert.equal(plainValue("IN_PRODUCTION"), "In production");
      assert.equal(
        readableItemName({ product: "FITTED", fabric: "ESSENTIALS_170", color: "BLACK" }, [{ key: "ESSENTIALS_170", name: "ESSENTIALS", gsm: "170 GSM Cotton" }]),
        "Fitted, Essentials 170 GSM, Black",
      );
    },
    "the file viewer only opens our own file routes"() {
      assert.equal(safeFileSrc("/api/assets/abc123/file"), "/api/assets/abc123/file");
      assert.equal(safeFileSrc("https://evil.example/x.png"), null);
      assert.equal(safeFileSrc("/api/assets/../admin/file"), null);
      assert.equal(safeFileSrc("//evil.example/api/assets/a/file"), null);
      assert.equal(fileDownloadUrl("/api/assets/a/file"), "/api/assets/a/file?download=1");
      assert.equal(fileDownloadUrl("/api/mockups/a/file"), "/api/mockups/a/file");
    },
    "delivery estimate skips Friday and Saturday"() {
      // Thursday 3 Dec 2026 + 1 working day = Sunday 6 Dec 2026.
      const out = addWorkingDays(new Date(Date.UTC(2026, 11, 3, 10)), 1);
      assert.equal(out.getUTCDay(), 0);
    },
  });
}
