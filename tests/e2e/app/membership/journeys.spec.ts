import { expect, test } from "@playwright/test";
import { db } from "../../helpers/db";
import { loginWithEmail, makeE2eAuthEmail } from "../../helpers/auth";

// Recurring classes have ended: past members can see their records, but not buy.
test("a past member sees their class records and nothing to buy", async ({ page }) => {
  const email = makeE2eAuthEmail("membership-history");
  await db.user.create({ data: { email, firstName: "Taylor", isOnboarded: true } });
  await loginWithEmail(page, email);
  await page.goto("/dashboard/membership");

  const history = page.locator("main").filter({
    has: page.getByRole("heading", { name: "Class account history" }),
  });
  await expect(history.getByText("Recurring online classes have ended.").first()).toBeVisible();
  await expect(history.getByText("Class credit ledger balance: 0").first()).toBeVisible();
  await expect(history.getByText("No billing records.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Start|Pack|Buy|Resume/ })).toHaveCount(0);
  await expect(page.getByText("Cancel class membership")).toHaveCount(0);
});

test("a past member sees the membership they had", async ({ page }) => {
  const email = makeE2eAuthEmail("membership-past");
  const user = await db.user.create({ data: { email, firstName: "Taylor", isOnboarded: true } });
  await db.membershipSubscription.create({
    data: {
      userId: user.id,
      plan: "movewell",
      status: "cancelled",
      pricePence: 3500,
      classesPerWeek: 99,
    },
  });
  await loginWithEmail(page, email);
  await page.goto("/dashboard/membership");

  await expect(page.getByRole("heading", { name: "Move Well Membership" }).first()).toBeVisible();
  await expect(page.getByText("cancelled").first()).toBeVisible();
});
