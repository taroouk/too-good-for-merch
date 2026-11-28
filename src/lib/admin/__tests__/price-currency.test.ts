// file: src/lib/admin/__tests__/price-currency.test.ts
// Typing prices in EGP: what the admin types is what the customer sees.
import assert from "node:assert/strict";
import { adjustPriceIn, egpToUsd, usdToEgp } from "../price-currency";
import { bulkPriceRows, buildPriceGrid } from "../price-grid";
import { convertUsdCentsToPaymentCents } from "../../../pricing/currency";
import { runSuite } from "../../../testing/test-harness";

export async function runAll() {
  return runSuite("lib/admin/price-currency", {
    "every whole pound typed shows customers exactly that, and checkout charges exactly that for one piece (rates up to 100)"() {
      for (const rate of [1, 15.7, 30.9, 47.35, 48.5, 50, 51.123, 63.99, 99.9, 100]) {
        for (let egp = 1; egp <= 3000; egp++) {
          const usd = egpToUsd(egp, rate);
          assert.equal(Math.round(usd * 100) / 100, usd, "a whole number of cents");
          assert.equal(usdToEgp(usd, rate), egp, `${egp} EGP at ${rate}: saved ${usd}`);
          assert.equal(convertUsdCentsToPaymentCents(Math.round(usd * 100), rate), egp * 100);
        }
      }
    },
    "above 100 EGP per USD it returns the nearest reachable price, never zero"() {
      for (const egp of [1, 7, 449, 451, 1000]) {
        const usd = egpToUsd(egp, 150);
        assert.ok(usd > 0 && Math.abs(usdToEgp(usd, 150) - egp) <= 1, `${egp}: ${usdToEgp(usd, 150)}`);
      }
    },
    "a bulk change in EGP moves the price customers see by exactly that, in whole pounds"() {
      assert.equal(usdToEgp(adjustPriceIn("EGP", 8.02, "fixed", 25, 50), 50), 426);
      assert.equal(usdToEgp(adjustPriceIn("EGP", 8.02, "fixed", -1, 48.5), 48.5), usdToEgp(8.02, 48.5) - 1);
      assert.equal(usdToEgp(adjustPriceIn("EGP", 8.02, "percent", 10, 50), 50), 441);
      assert.equal(adjustPriceIn("EGP", 8.02, "percent", 0.01, 50), 8.02, "a change that rounds to nothing changes nothing");
      assert.equal(usdToEgp(adjustPriceIn("EGP", 1, "fixed", -5000, 50), 50), 1, "never free");
      assert.equal(adjustPriceIn("USD", 8, "percent", 10, 50), 8.8);
    },
    "the bulk tool covers built-in default prices, not only stored ones"() {
      const columns = buildPriceGrid([], [{ product: "FITTED", fabric: "ESSENTIALS_170" }]);
      const rows = bulkPriceRows(columns, []);
      assert.equal(rows.length, 10);
      assert.ok(rows.every((row) => row.ruleId === null && row.unitPrice > 0));
    },
  });
}
