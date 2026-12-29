import { expect, test } from "@playwright/test";
import { db } from "../../helpers/db";
import { loginWithEmail, makeE2eAuthEmail } from "../../helpers/auth";

// Recurring classes have ended: past members can see their records and cancel, but not buy.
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

test("a member can still cancel a class membership", async ({ page }) => {
  const email = makeE2eAuthEmail("membership-cancel");
  const user = await db.user.create({ data: { email, firstName: "Taylor", isOnboarded: true } });
  const membership = await db.membershipSubscription.create({
    data: {
      userId: user.id,
      plan: "movewell",
      status: "active",
      pricePence: 3500,
      classesPerWeek: 99,
    },
  });
  await loginWithEmail(page, email);
  await page.goto("/dashboard/membership");

  await page.getByText("Cancel class membership").click();
  await page.getByRole("button", { name: "Confirm membership cancellation" }).click();
  await expect(page.getByText(/Cancellation scheduled|cancelled/).first()).toBeVisible();
  await expect(page.getByText("Cancel class membership")).toHaveCount(0);
  const saved = await db.membershipSubscription.findUniqueOrThrow({
    where: { id: membership.id },
  });
  expect(saved.cancelAtPeriodEnd || saved.status === "cancelled").toBe(true);
});
