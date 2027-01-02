import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { db } from "../helpers/db";
import { signInAdminFixture } from "../helpers/admin-login";

test("a private page asks for a login first, then opens", async ({ page, request }) => {
  const path = "/admin/retreats?view=past";
  const direct = await request.get(path, { maxRedirects: 0 });
  expect(direct.status()).toBe(307);
  expect(direct.headers().location).toContain(`/login?redirect=${encodeURIComponent(path)}`);

  // The header link to the client area is fetched ahead of a click, which mustn't be remembered
  // as "go to login" once they have logged in.
  const email = `login-redirect-${randomUUID()}@example.test`;
  await db.user.create({ data: { email, role: "owner_admin", emailVerified: new Date() } });
  await page.goto("/");
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard$/);
  await signInAdminFixture(page, email, path);
  await expect(page.locator("#admin-main")).toBeVisible();

  // Going to login while logged in leads back, without bouncing between the two.
  const visits: string[] = [];
  page.on("request", (sent) => {
    if (sent.isNavigationRequest()) visits.push(new URL(sent.url()).pathname);
  });
  page.on("framenavigated", (frame) => visits.push(new URL(frame.url()).pathname));
  await page.goto("/login?redirect=%2Fdashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.waitForTimeout(2000);
  // Once they reach the dashboard, they stay there.
  expect(visits.slice(visits.indexOf("/dashboard"))).not.toContain("/login");
  await db.user.deleteMany({ where: { email } });
});
