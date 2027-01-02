import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CURRENT_HEALTH_WAIVER_VERSION, CURRENT_TERMS_VERSION } from "@/data/legal-documents";
import { db } from "../helpers/db";
import { signInAdminFixture } from "../helpers/admin-login";

const PREFIX = "clean-up-e2e-";
const newEmail = () => `${PREFIX}${randomUUID()}@example.test`;
const DAY = 86_400_000;

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
};

test.afterAll(async () => {
  const mine = { startsWith: PREFIX };
  await db.outsideDeletionTask.deleteMany({ where: { service: mine } });
  await db.coachingClientProfile.deleteMany({ where: { user: { email: mine } } });
  await db.adminActionLog.deleteMany({ where: { actor: { email: mine } } });
  await db.user.deleteMany({ where: { email: mine } });
});

for (const [device, width] of [
  ["a laptop", 1280],
  ["a phone", 390],
] as const)
  test(`the data clean-up page shows what's due on ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const admin = newEmail();
    await db.user.create({
      data: { email: admin, role: "owner_admin", emailVerified: new Date() },
    });
    const name = `Robin${randomUUID().slice(0, 6)}`;
    await db.user.create({
      data: { email: newEmail(), firstName: name, lastActiveAt: new Date(Date.now() - 250 * DAY) },
    });
    const service = `${PREFIX}${device}`;
    await db.outsideDeletionTask.create({
      data: { service, instruction: "Delete this client.", name: "Sam Lee", email: newEmail() },
    });
    await signInAdminFixture(page, admin, "/admin/data-clean-up");
    await expect(page.getByRole("heading", { name: "Data clean-up", level: 1 })).toBeVisible();
    await expect(page.getByText("Clean-up is off, so nothing is being deleted")).toBeVisible();
    await expect(page.getByRole("link", { name })).toBeVisible();
    await expectAccessible(page);
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(wide).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath("page.png"), fullPage: true });

    await page.getByRole("button", { name: `Mark as done: ${service}, Sam Lee` }).click();
    await expect(page.getByText(`${service}:`)).toHaveCount(0);
  });

test("someone with coaching is told to finish it, and can delete their account after", async ({
  page,
}) => {
  const email = newEmail();
  const user = await db.user.create({
    data: {
      email,
      firstName: "Robin",
      lastName: "Vale",
      emailVerified: new Date(),
      hasAgreedToTerms: true,
      termsAgreedAt: new Date(),
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      hasAgreedToHealth: true,
      healthAgreedAt: new Date(),
      acceptedHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
    },
  });
  await db.coachingClientProfile.create({
    data: { userId: user.id, tier: "unsure", status: "active" },
  });
  await signInAdminFixture(page, email, "/account");
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("listitem")).toHaveText(["Coaching"]);
  await expect(dialog.getByRole("button", { name: /Permanently/ })).toHaveCount(0);
  await expectAccessible(page);
  await page.screenshot({ path: test.info().outputPath("finish-first.png") });
  await dialog.getByRole("button", { name: "Keep account" }).click();

  await db.coachingClientProfile.deleteMany({ where: { userId: user.id } });
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(dialog.getByText("up to 6 months")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("delete.png") });

  // A second browser that's still logged in when the account goes.
  const other = await page
    .context()
    .browser()!
    .newContext({
      storageState: await page.context().storageState(),
    });
  await dialog.getByRole("button", { name: "Permanently delete account" }).click();
  await expect(page).not.toHaveURL(/\/account/);
  expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toContain("redacted");

  const otherPage = await other.newPage();
  await expect(async () => {
    await otherPage.goto("/account");
    await expect(otherPage).toHaveURL(/\/login/, { timeout: 5000 });
  }).toPass({ timeout: 75_000 });
  await other.close();
  await db.privacyRequest.deleteMany({ where: { userId: user.id } });
  await db.adminActionLog.deleteMany({ where: { actorUserId: user.id } });
  await db.user.delete({ where: { id: user.id } });
});
