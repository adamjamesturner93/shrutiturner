import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { db } from "../helpers/db";

test("the account deletion page is public, names the app and is accessible", async ({ page }) => {
  await page.goto("/account-deletion");
  await expect(page.getByRole("heading", { level: 1, name: "Delete your account" })).toBeVisible();
  for (const name of [
    "In the Shruti Turner app",
    "On the website",
    "By email",
    "What is deleted",
    "What is kept, and for how long",
  ])
    await expect(page.getByRole("heading", { name })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include("main").analyze();
  expect(violations).toEqual([]);

  await page.setViewportSize({ width: 320, height: 700 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the app can log in, use its token and delete the account", async ({ request }) => {
  const email = `app-${randomUUID()}@example.test`;
  const user = await db.user.create({ data: { email, firstName: "Sam" } });
  const api = "/api/app/v1";

  const sent = await request.post(`${api}/auth/code`, { data: { email } });
  expect(await sent.json()).toMatchObject({ success: true, data: { sent: true } });
  await expect.poll(() => db.authChallenge.count({ where: { email, consumedAt: null } })).toBe(1);

  const login = await request.post(`${api}/auth/session`, {
    // The test site always issues this code.
    data: { email, code: "123456", platform: "android", appVersion: "1.0.0" },
  });
  expect(login.status()).toBe(200);
  const headers = { authorization: `Bearer ${(await login.json()).data.token}` };

  const me = await request.get(`${api}/me`, { headers });
  expect(me.headers()["cache-control"]).toBe("private, no-store");
  expect((await me.json()).data.user.id).toBe(user.id);
  expect((await request.get("/api/me", { headers })).status()).toBe(401);
  expect((await request.get(`${api}/config`)).status()).toBe(200);

  expect((await request.delete(`${api}/me`, { headers })).status()).toBe(200);
  expect((await request.get(`${api}/me`, { headers })).status()).toBe(401);
});
