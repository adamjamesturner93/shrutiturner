import { expect, test } from "@playwright/test";

test("a referral link shared before the scheme ended lands on coaching", async ({ page }) => {
  await page.goto("/r/friend-code");

  await expect(page).toHaveURL(/\/coaching$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
