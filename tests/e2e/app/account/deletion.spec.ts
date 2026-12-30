import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { encode } from "next-auth/jwt";
import { db } from "../../helpers/db";

test("an account with a live subscription explains how to cancel, and deletion ends the login", async ({
  page,
  baseURL,
}) => {
  const stripeSubscriptionId = `sub_deletion_${Date.now()}`;
  const user = await db.user.create({
    data: {
      email: `deletion-${Date.now()}@example.test`,
      firstName: "Sam",
      lastName: "Lee",
      role: "owner_admin",
      isOnboarded: true,
      emailVerified: new Date(),
      coachingProfile: {
        create: {
          tier: "coaching",
          status: "active",
          stripeSubscriptionId,
          subscriptionProjection: {
            create: {
              stripeSubscriptionId,
              status: "active",
              unitAmountPence: 18000,
              interval: "month",
              lastStripeEventAt: new Date(),
            },
          },
        },
      },
    },
  });
  const value = await encode({
    token: { id: user.id, sub: user.id, email: user.email, role: user.role, name: "Sam Lee" },
    secret: process.env.AUTH_SECRET || "development-auth-secret",
    salt: "authjs.session-token",
  });
  await page.context().addCookies([{ name: "authjs.session-token", value, url: baseURL! }]);

  await page.goto("/dashboard/account");
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Permanently delete account" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Cancel it first");
  await expect(dialog.getByRole("link", { name: "Manage your coaching billing" })).toHaveAttribute(
    "href",
    "/dashboard/coaching"
  );
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(violations).toEqual([]);

  await db.coachingSubscriptionProjection.updateMany({
    where: { stripeSubscriptionId },
    data: { cancelAtPeriodEnd: true },
  });
  await dialog.getByRole("button", { name: "Permanently delete account" }).click();
  await expect
    .poll(async () => (await db.user.findUniqueOrThrow({ where: { id: user.id } })).deletedAt)
    .not.toBeNull();

  // The same login, used again after the account has gone.
  await expect(page).not.toHaveURL(/\/dashboard/);
  await page.waitForLoadState("load");
  await page.context().addCookies([{ name: "authjs.session-token", value, url: baseURL! }]);
  expect((await page.request.get("/api/me")).status()).toBe(401);
  for (const path of ["/dashboard", "/admin", "/account"]) {
    await page.context().addCookies([{ name: "authjs.session-token", value, url: baseURL! }]);
    await page.goto(path);
    // The dashboard asks for a login in place; the others go to the login page.
    if (path === "/dashboard")
      await expect(page.getByRole("heading", { name: "Sign In Required" })).toBeVisible();
    else await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText("Sam Lee")).toHaveCount(0);
  }
});
