import { test, expect } from "../fixtures/guard";
import { createUserAndLogin, openDesigner, uniqueEmail, uploadAndPlace } from "../fixtures/helpers";

// One upload can be printed on several placements.
test("one upload goes on several placements, is restored, and removing the upload takes it off all of them", async ({ page }) => {
  await createUserAndLogin(page, uniqueEmail("same"));
  await openDesigner(page);
  await uploadAndPlace(page);
  const tile = page.locator("button.studio-upload-slot").first();
  const count = (n: number) => page.getByText(new RegExp(`^\\s*${n} ?/ ?4\\s*$`));

  for (const [placement, total] of [["Left Chest", 2], ["Full Back", 3]] as const) {
    await page.getByRole("button", { name: placement, exact: true }).click();
    await tile.click({ position: { x: 20, y: 8 } }); // the label under the picture is its own button
    await page.getByRole("button", { name: /place it/i }).click();
    await expect(count(total)).toBeVisible({ timeout: 15_000 });
  }
  await expect(page.locator(".studio-upload-onshirt").first()).toContainText("+2");

  const saved = page.waitForResponse((r) => r.url().includes("/api/mockups/nanobanana"), { timeout: 45_000 });
  await page.getByRole("button", { name: /save t-shirt/i }).click();
  expect((await saved).status()).toBe(200);

  await page.waitForTimeout(4000); // front and back previews both finish
  await openDesigner(page, "continue");
  await expect(count(3)).toBeVisible({ timeout: 15_000 });

  // removing the upload takes it off every placement
  await page.locator("button.studio-upload-remove").first().click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(count(0)).toBeVisible({ timeout: 15_000 });
});
