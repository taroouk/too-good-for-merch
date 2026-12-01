import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/guard";
import { adminLoginApi } from "../fixtures/helpers";

// Pricing page: prices typed in EGP are exactly what the customer is quoted; USD still works; converter, rate preview and bulk.
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}-${test.info().project.name}.png` });
};

// This test changes prices and the exchange rate that every later spec relies on, so whatever it found is put back (pass or fail).
let pricingBefore: unknown;
test.beforeEach(async ({ request }) => {
  const res = await request.post("/api/qa-sim/pricing-snapshot", { data: {} });
  expect(res.ok()).toBeTruthy();
  pricingBefore = await res.json();
});
test.afterEach(async ({ request }) => {
  expect((await request.post("/api/qa-sim/pricing-snapshot", { data: { restore: pricingBefore } })).ok()).toBeTruthy();
});

test("pricing in EGP and USD: what is typed is what the customer pays", async ({ page }) => {
  test.setTimeout(180_000);
  await adminLoginApi(page);
  // a known rate: 1 USD = 50 EGP (typed on the pricing page itself, with its preview)
  await page.goto("/admin/pricing");
  const rate = page.getByRole("textbox", { name: "Exchange rate" }).or(page.getByRole("spinbutton", { name: "Exchange rate" }));
  const setRate = async (value: string) => {
    await expect(async () => { await rate.fill(value); await expect(page.getByTestId("rate-preview")).toBeVisible({ timeout: 1500 }); }).toPass({ timeout: 20_000 });
    await page.getByRole("button", { name: "Save rate" }).click();
    await page.getByRole("button", { name: "Change rate" }).click();
    await expect(page.getByText(`1 USD = ${value} EGP`).first()).toBeVisible({ timeout: 15_000 });
    await page.goto("/admin/pricing");
  };
  if ((await rate.inputValue()) === "48.5") await setRate("50"); // an earlier run on the same database
  await setRate("48.5");

  // converter, both directions
  await expect(async () => {
    await page.getByRole("spinbutton", { name: "Converter EGP" }).fill("450");
    await expect(page.getByRole("spinbutton", { name: "Converter USD" })).toHaveValue("9.28", { timeout: 1500 });
  }).toPass({ timeout: 20_000 });
  await page.getByRole("spinbutton", { name: "Converter USD" }).fill("10");
  await expect(page.getByRole("spinbutton", { name: "Converter EGP" })).toHaveValue("485");
  await shot(page, "p1-currency");

  const quote = async () => (await (await page.request.post("/api/pricing/quote", { data: { product: "FITTED", fabric: "ESSENTIALS_170", quantity: 1, placements: [] } })).json());
  const cellEgp = page.getByRole("spinbutton", { name: "FITTED ESSENTIALS_170 1-10 unit price in EGP" });
  const cellUsd = page.getByRole("spinbutton", { name: "FITTED ESSENTIALS_170 1-10 unit price in USD" });
  const priceGroup = page.locator("form", { has: page.locator('input[name="edits"]') }).getByRole("group", { name: "Price currency" });

  // switching currency back and forth changes nothing
  const before = await cellEgp.inputValue();
  await priceGroup.getByRole("button", { name: "USD ($)" }).click();
  await expect(cellUsd).toHaveValue("8.02");
  await priceGroup.getByRole("button", { name: "EGP (جنيه)" }).click();
  await expect(cellEgp).toHaveValue(before);
  await expect(page.getByText("No changes")).toBeVisible();

  // type an EGP price, save, and the customer's quote is exactly it
  await cellEgp.fill("450");
  await expect(page.getByText("1 unsaved change")).toBeVisible();
  await shot(page, "p2-grid");
  await page.getByRole("button", { name: /^Save 1 change$/ }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(cellEgp).toHaveValue("450", { timeout: 15_000 });
  await expect.poll(async () => JSON.stringify(await quote()), { timeout: 15_000 }).toMatch(/9\.28/);
  const studio = await page.context().newPage();
  await studio.goto("/studio/start");
  await expect(studio.getByText("EGP 450").first()).toBeVisible({ timeout: 30_000 });
  await studio.close();

  // bulk +25 EGP on every Fitted price, built-in defaults included
  await page.goto("/admin/pricing");
  const bulk = page.locator("form", { has: page.locator('input[name="includePlacements"]') });
  const other = page.getByRole("spinbutton", { name: "FITTED ESSENTIALS_170 11-30 unit price in EGP" });
  const otherBefore = Number(await other.inputValue());
  await expect(async () => {
    await bulk.locator('select[name="product"]').selectOption("FITTED");
    await bulk.getByRole("group", { name: "Change type" }).getByRole("button", { name: "EGP" }).click();
    await bulk.getByRole("spinbutton", { name: "Amount" }).fill("25");
    await expect(bulk.getByRole("button", { name: /^Apply to [1-9]\d* prices?$/ })).toBeEnabled({ timeout: 1500 });
  }).toPass({ timeout: 20_000 });
  await bulk.getByRole("button", { name: /^Apply to/ }).click();
  await page.getByRole("button", { name: "Apply change" }).click();
  await expect(other).toHaveValue(String(otherBefore + 25), { timeout: 20_000 });
  await expect(cellEgp).toHaveValue("475");

  // a placement price typed in EGP
  const form = page.locator('form:has(input[name="placement"][value="LEFT_CHEST"])').first();
  await form.getByRole("spinbutton").fill("97");
  await form.getByRole("button", { name: /^save$/i }).click();
  await expect.poll(async () => {
    const q = await (await page.request.post("/api/pricing/quote", { data: { product: "FITTED", fabric: "ESSENTIALS_170", quantity: 1, placements: ["LEFT_CHEST"] } })).json();
    return JSON.stringify(q);
  }, { timeout: 15_000 }).toMatch(/11\.79|11\.8/); // 475 EGP = 9.79 USD, + 97 EGP = 2.00 USD

  // no sideways overflow of the page itself
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/admin/pricing");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `scroll at ${width}`).toBeLessThanOrEqual(1);
    const clipped = await page.evaluate(() => {
      const W = document.documentElement.clientWidth;
      const scrolls = (e: Element) => { for (let p = e.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true; return false; };
      return [...document.querySelectorAll("main *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > W + 2 && !scrolls(e) && !e.closest("details:not([open])"); }).length;
    });
    expect(clipped, `clipped elements at ${width}`).toBe(0);
    await shot(page, `p3-${width}`);
  }
});
