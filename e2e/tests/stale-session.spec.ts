import { test, expect } from "../fixtures/guard";
import { buildInfo, buildIdFromUrl, createUserAndLogin, openDesigner, PASSWORD, uniqueEmail, uploadAndPlace } from "../fixtures/helpers";

// The browser can still look signed in while the server no longer accepts that session (account removed or blocked, or the app now points
// at another database). The preview request answers 401. The Studio must then ASK the customer to sign in and keep asking -- not flash
// the sign-in dialog, close it because the browser "is" signed in, and drop them back on Save for ever.
test("a session the server refuses: Save opens a sign-in dialog that stays, and signing in again saves the design", async ({ page }) => {
  const email = uniqueEmail("stale");
  await createUserAndLogin(page, email);
  await openDesigner(page);
  await uploadAndPlace(page);
  const buildId = buildIdFromUrl(page);

  // saving the design still works; only the preview request is refused, as the server does when it no longer recognises the session
  const refuse = "**/api/mockups/nanobanana";
  await page.route(refuse, (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ ok: false, error: "Sign in to generate your preview." }) }));
  await page.getByRole("button", { name: /save t-shirt/i }).click();
  const dialogTitle = page.getByRole("heading", { name: /log in or sign up/i });
  await expect(dialogTitle).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(4000);
  await expect(dialogTitle, "the sign-in dialog is still there").toBeVisible();

  // signing in again through that dialog continues the design
  await page.unroute(refuse);
  await page.getByPlaceholder("you@email.com").fill(email);
  await page.getByPlaceholder("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /^log in$/i }).last().click();
  await expect(dialogTitle).toBeHidden({ timeout: 30_000 });
  const save = page.getByRole("button", { name: /save t-shirt/i });
  await expect(save).toBeVisible({ timeout: 30_000 });
  await save.click();
  await expect.poll(async () => (await buildInfo(page, buildId)).aiMockupId, { timeout: 60_000 }).not.toBeNull();
});
