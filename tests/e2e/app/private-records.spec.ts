import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { encode } from "next-auth/jwt";
import { db } from "../helpers/db";

// The default for PRIVATE_RECORDS_EMAIL, which is also the seeded owner.
const KEEPER = "shruti@shrutiturner.co.uk";
const PREFIX = "private-records-e2e-";

async function signIn(page: Page, email: string) {
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  const token = await encode({
    token: { id: user.id, sub: user.id, email, role: user.role },
    secret: process.env.AUTH_SECRET || "development-auth-secret",
    salt: "authjs.session-token",
  });
  await page
    .context()
    .addCookies([{ name: "authjs.session-token", value: token, domain: "127.0.0.1", path: "/" }]);
}

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
};

let createdKeeper = false;
test.beforeAll(async () => {
  const keeper = await db.user.findUnique({ where: { email: KEEPER } });
  createdKeeper = !keeper;
  await db.user.upsert({
    where: { email: KEEPER },
    create: { email: KEEPER, role: "owner_admin", emailVerified: new Date() },
    update: { role: "owner_admin", emailVerified: new Date() },
  });
});
test.afterAll(async () => {
  const mine = { startsWith: PREFIX };
  await db.legalHold.deleteMany({ where: { email: mine } });
  await db.participationPerson.deleteMany({ where: { email: mine } });
  await db.user.deleteMany({ where: { email: mine } });
  if (createdKeeper) {
    const actor = { email: KEEPER };
    await db.adminActionLog.deleteMany({ where: { actor } });
    await db.user.deleteMany({ where: actor });
  }
});

for (const [device, width] of [
  ["a laptop", 1280],
  ["a phone", 390],
] as const)
  test(`Shruti opens a record and manages a hold on ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const name = `Robin ${randomUUID().slice(0, 8)}`;
    const email = `${PREFIX}${randomUUID()}@example.test`;
    await db.participationPerson.create({
      data: {
        email,
        firstName: name,
        nameKey: name.toLowerCase(),
        records: {
          create: {
            type: "health_declaration",
            sourceKey: `${PREFIX}${randomUUID()}`,
            occurredAt: new Date("2026-02-01"),
            dataJson: { declaration: { conditions: { knee_pain_injury: true } } },
          },
        },
      },
    });
    await signIn(page, KEEPER);
    await page.goto("/admin/private-records");
    await page.getByLabel("Name or email address").fill(name);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("1 found")).toBeVisible();
    await expect(page.getByText("Health declaration")).toHaveCount(0);

    await page.getByRole("button", { name: `Open ${name}'s record` }).click();
    await page.getByLabel("A claim", { exact: true }).check();
    await page.getByLabel("What is it about?").fill("Test claim");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Open record" }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeFocused();
    await expect(page.getByText("Knee", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Add a legal hold" }).click();
    await page.getByLabel("Why is it needed?").fill("Test hold");
    const review = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel("Look at it again on").fill(review);
    await expectAccessible(page);
    await page.screenshot({ path: test.info().outputPath("record.png"), fullPage: true });
    await page.getByRole("button", { name: "Add hold", exact: true }).click();
    await expect(page.getByText("Hold added.")).toBeVisible();

    await page.getByRole("button", { name: `Lift the hold for ${name}` }).click();
    await page.getByLabel("Why is it no longer needed?").fill("Test finished");
    await page.getByRole("button", { name: "Lift the hold", exact: true }).click();
    await expect(page.getByText(`The hold for ${name} is lifted.`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false
    );
    await page.screenshot({ path: test.info().outputPath("holds.png"), fullPage: true });
  });

test("another admin is told it's only for Shruti", async ({ page }) => {
  const email = `${PREFIX}${randomUUID()}@example.test`;
  await db.user.create({ data: { email, role: "owner_admin", emailVerified: new Date() } });
  await signIn(page, email);
  await page.goto("/admin/private-records");
  await expect(page.getByText("Only Shruti's own login can open private records.")).toBeVisible();
  await expect(page.getByLabel("Name or email address")).toHaveCount(0);
});
