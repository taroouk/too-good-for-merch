// file: src/lib/admin/__tests__/money-and-flow.test.ts
import assert from "node:assert/strict";
import { refundedUsdCents } from "../currency-aggregates";
import { parseRefundAmount, paymentLinkBlocker } from "../payment-rules";
import { getPaymobHealth } from "../paymob-health";
import { availableStatusChanges, orderTransitionProblem } from "../../orders/status-flow";
import { isRecordedPartialRefund } from "../../payments/webhook-event";
import { buildBespokeQuoteEmail } from "../../notify/bespoke-content";
import { runSuite } from "../../../testing/test-harness";

export async function runAll() {
  return runSuite("admin/money-and-flow", {
    "a cancelled order that was paid is reinstated as PAID and can go to production"() {
      assert.deepEqual(availableStatusChanges({ status: "CANCELLED", paymentStatus: "PAID" }), ["PAID"]);
      assert.deepEqual(availableStatusChanges({ status: "CANCELLED", paymentStatus: "UNPAID" }), ["NEW"]);
      assert.deepEqual(availableStatusChanges({ status: "CANCELLED", paymentStatus: "REFUNDED" }), []);
      // orders already stuck as NEW + PAID by the old rule
      assert.equal(orderTransitionProblem({ status: "NEW", paymentStatus: "PAID" }, "IN_PRODUCTION"), null);
    },
    "nothing is produced, shipped or completed unless it is paid; cancelling stays possible"() {
      for (const paymentStatus of ["UNPAID", "PENDING", "FAILED", "REFUNDED"]) {
        assert.ok(orderTransitionProblem({ status: "NEW", paymentStatus }, "IN_PRODUCTION"));
        assert.ok(orderTransitionProblem({ status: "PAID", paymentStatus }, "IN_PRODUCTION"));
        assert.ok(orderTransitionProblem({ status: "IN_PRODUCTION", paymentStatus }, "SHIPPED"));
        assert.deepEqual(availableStatusChanges({ status: "IN_PRODUCTION", paymentStatus }), ["CANCELLED"]);
      }
      assert.equal(orderTransitionProblem({ status: "IN_PRODUCTION", paymentStatus: "PAID" }, "SHIPPED"), null);
      assert.equal(orderTransitionProblem({ status: "SHIPPED", paymentStatus: "REFUNDED" }, "COMPLETED"), null);
    },
    "refund amount: empty = everything left; never more than what is left"() {
      const order = { totalCents: 50_000, refundedCents: 20_000 };
      assert.deepEqual(parseRefundAmount("", order), { ok: true, cents: 30_000 });
      assert.deepEqual(parseRefundAmount("150.50", order), { ok: true, cents: 15_050 });
      for (const bad of ["300.01", "0", "-5", "abc", "1.234", "1e3"]) assert.equal(parseRefundAmount(bad, order).ok, false, bad);
      assert.equal(parseRefundAmount("", { totalCents: 100, refundedCents: 100 }).ok, false);
    },
    "payment link: refused for paid, refunded and cancelled orders"() {
      assert.equal(paymentLinkBlocker({ status: "NEW", paymentStatus: "FAILED" }), null);
      assert.ok(paymentLinkBlocker({ status: "CANCELLED", paymentStatus: "UNPAID" }));
      assert.ok(paymentLinkBlocker({ status: "PAID", paymentStatus: "PAID" }));
    },
    "Paymob checklist follows the flow checkout uses"() {
      const shared = { PAYMOB_INTEGRATION_ID: "1", PAYMOB_HMAC_SECRET: "x" };
      assert.equal(getPaymobHealth({ ...shared, PAYMOB_SECRET_KEY: "s", PAYMOB_PUBLIC_KEY: "p" }).allConfigured, true);
      assert.deepEqual(getPaymobHealth({ ...shared, PAYMOB_SECRET_KEY: "s" }).missingRequired.map((i) => i.envVar), ["PAYMOB_PUBLIC_KEY"]);
      assert.equal(getPaymobHealth({ ...shared, PAYMOB_API_KEY: "a", PAYMOB_IFRAME_ID: "2" }).allConfigured, true);
      assert.deepEqual(getPaymobHealth({ ...shared, PAYMOB_FLOW: "intention", PAYMOB_API_KEY: "a", PAYMOB_IFRAME_ID: "2" }).missingRequired.map((i) => i.envVar), ["PAYMOB_SECRET_KEY", "PAYMOB_PUBLIC_KEY"]);
    },
    "webhook: a partial refund we recorded never closes the order; a full one still does"() {
      const order = { totalCents: 50_000, refundedCents: 20_000, paymobTransactionId: "77" };
      assert.equal(isRecordedPartialRefund({ id: 78, amount_cents: 20_000, has_parent_transaction: true }, order), true);
      assert.equal(isRecordedPartialRefund({ id: 77, amount_cents: 50_000, is_refunded: true, refunded_amount_cents: 20_000 }, order), true);
      assert.equal(isRecordedPartialRefund({ id: 77, amount_cents: 50_000, is_refunded: true, refunded_amount_cents: 50_000 }, order), false);
      assert.equal(isRecordedPartialRefund({ id: 77, amount_cents: 50_000, is_refunded: true }, { ...order, refundedCents: 0 }), false);
      assert.equal(isRecordedPartialRefund({ id: 79, amount_cents: 20_000, success: true }, order), false, "a payment of the wrong amount is still a mismatch");
    },
    "the USD share of a partial refund uses the order's own total"() {
      assert.equal(refundedUsdCents({ canonicalTotalUsdCents: 1000, totalCents: 50_000, refundedCents: 12_500 }), 250);
      assert.equal(refundedUsdCents({ canonicalTotalUsdCents: null, totalCents: 50_000, refundedCents: 12_500 }), 0);
    },
    "quote email: price and note included, markup escaped, no link for guests"() {
      const mail = buildBespokeQuoteEmail({ requestNumber: "BR-1", customerName: "<b>A</b>", priceLabel: "EGP 500", note: "<i>n</i>", updated: false, requestsUrl: null });
      assert.ok(mail.text.includes("EGP 500") && mail.html.includes("&lt;b&gt;A") && !mail.html.includes("<i>n") && !mail.html.includes("href"));
    },
  });
}
