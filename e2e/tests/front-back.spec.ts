import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/guard";
import { adminLoginApi, createUserAndLogin, gotoStudioPage, openDesigner, uniqueEmail, uploadAndPlace } from "../fixtures/helpers";

// A design printed on the front AND the back shows both sides everywhere: Bag, Wishlist, Checkout, Orders, and the Dashboard.
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS_DIR;
  if (!dir) return;
  await page.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))));
  await page.screenshot({ path: `${dir}/${name}-${test.info().project.name}.png`, fullPage: false });
};

// Both pictures are there, are real mockups of this design, and actually load.
const bothMockups = async (page: Page, front: ReturnType<Page["locator"]>, back: ReturnType<Page["locator"]>) => {
  for (const img of [front.first(), back.first()]) {
    await expect(img).toHaveAttribute("src", /\/api\/mockups\/[^/]+\/file/, { timeout: 20_000 });
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  }
  expect(await front.first().getAttribute("src")).not.toBe(await back.first().getAttribute("src"));
};

test("front + back artwork shows both sides in the bag, wishlist, checkout, orders and the dashboard", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const email = uniqueEmail("fb");
  await createUserAndLogin(page, email);
  await openDesigner(page);
  await page.getByRole("button", { name: "Full Front", exact: true }).click();
  await uploadAndPlace(page);
  await page.getByRole("button", { name: "Full Back", exact: true }).click();
  await page.locator("button.studio-upload-slot").first().click({ position: { x: 20, y: 8 } });
  await page.getByRole("button", { name: /place it/i }).click();
  await expect(page.getByText(/^\s*2 ?\/ ?4\s*$/)).toBeVisible({ timeout: 15_000 });

  let answers = 0;
  page.on("response", (r) => { if (r.url().includes("/api/mockups/nanobanana") && r.status() === 200) answers += 1; });
  await page.getByRole("button", { name: /save t-shirt/i }).click();
  await expect.poll(() => answers, { timeout: 60_000 }).toBeGreaterThanOrEqual(2); // one per side
  await page.waitForTimeout(2000);

  await gotoStudioPage(page);
  await page.getByRole("button", { name: /add to bag/i }).click();
  await expect(page.getByText(/added to your bag/i)).toBeVisible({ timeout: 20_000 });
  await page.goto("/bag");
  await bothMockups(page, page.getByRole("img", { name: "Design preview: front" }), page.getByRole("img", { name: "Design preview: back" }));
  await shot(page, "1-bag");

  await gotoStudioPage(page);
  const wished = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/studio/projects/"));
  await page.getByRole("button", { name: /add to wishlist/i }).click();
  await wished;
  await page.goto("/wishlist");
  await bothMockups(page, page.getByRole("img", { name: /: front$/ }), page.getByRole("img", { name: /: back$/ }));

  await page.goto("/checkout?cart=1");
  const visible = (side: string) => page.locator(`img[title="${side}"]:visible`);
  await bothMockups(page, visible("Front"), visible("Back"));
  await shot(page, "2-checkout");
  await page.getByRole("textbox", { name: "Full name" }).fill("Front Back Buyer");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.locator("#checkout-phone").fill("1001234567");
  await page.getByRole("textbox", { name: "Street address" }).fill("1 Test Street");
  await page.getByRole("textbox", { name: "City", exact: true }).fill("Cairo");
  await page.getByLabel(/i agree to the terms/i).check();
  await page.locator("button[type=submit]").click();
  await expect(page.getByText(/we couldn.t start your payment/i)).toBeVisible({ timeout: 40_000 }); // order made, Paymob not configured

  await page.goto("/orders");
  await bothMockups(page, page.getByRole("img", { name: "Your design: front" }), page.getByRole("img", { name: "Your design: back" }));
  const href = (await page.locator('a[href^="/orders/"]').first().getAttribute("href"))!;
  await page.goto(href);
  await bothMockups(page, page.getByRole("img", { name: "Your design: front" }), page.getByRole("img", { name: "Your design: back" }));
  const orderNumber = (await page.locator("main").innerText()).match(/TGFM-[A-Z0-9-]+/)![0];

  // ---- dashboard
  const ctx = await browser.newContext({ baseURL: process.env.E2E_BASE_URL, viewport: { width: 1440, height: 900 } });
  const admin = await ctx.newPage();
  await adminLoginApi(admin);
  await admin.goto(`/admin/orders?q=${orderNumber}`);
  await bothMockups(admin, admin.locator('img[alt="Front preview"]:visible'), admin.locator('img[alt="Back preview"]:visible'));
  await shot(admin, "3-admin-orders");
  await admin.locator('a[href^="/admin/orders/c"]:visible, table a:has-text("View"):visible').first().click();
  await bothMockups(admin, admin.getByRole("img", { name: "Mockup front" }), admin.getByRole("img", { name: "Mockup back" }));
  await expect(admin.getByText("Mockup — front")).toBeVisible();
  await expect(admin.getByText("Mockup — back")).toBeVisible();
  await shot(admin, "4-admin-order");

  await admin.goto(`/admin/artworks?q=${encodeURIComponent(email)}`);
  // the front picture is the saved artwork itself; the back is its mockup
  const savedFront = admin.locator('img[alt="Customer artwork"]').first();
  const savedBack = admin.locator('img[alt="Customer artwork, back"]').first();
  await expect(savedFront).toHaveAttribute("src", /\/api\/artworks\/[^/]+\/file/);
  await expect(savedBack).toHaveAttribute("src", /\/api\/mockups\/[^/]+\/file/);
  for (const img of [savedFront, savedBack]) await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await shot(admin, "5-admin-artworks");
  const zipHref = (await admin.locator('a[href^="/api/admin/artworks/"][href$="/zip"]').first().getAttribute("href"))!;
  const zip = await admin.request.get(zipHref);
  expect(zip.status()).toBe(200);
  expect((await zip.body()).toString("latin1")).toContain("mockup-back.");
  await ctx.close();
});
