import { expect, test } from "@playwright/test";
import { loginWithEmail, makeE2eAuthEmail } from "../helpers/auth";

for (const path of [
  "/programmes",
  "/programmes/rebuilding-your-strength",
  "/programmes/checkout/success?session_id=old",
]) {
  test(`${path} sends visitors to coaching`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/coaching(?:\?|$)/);
  });
}

test("old programme and class account pages lead back into My Studio", async ({ page }) => {
  await loginWithEmail(page, makeE2eAuthEmail("retired-pages"));
  for (const [path, destination] of [
    ["/dashboard/programmes", /\/dashboard$/],
    ["/dashboard/programmes/old/weeks/1", /\/dashboard$/],
    ["/dashboard/small-groups", /\/dashboard$/],
    ["/dashboard/small-groups/old", /\/dashboard$/],
    ["/dashboard/membership", /\/dashboard\/coaching$/],
  ] as const) {
    await page.goto(path);
    await expect(page).toHaveURL(destination);
  }
});
