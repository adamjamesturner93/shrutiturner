import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { RetreatEventKind } from "@prisma/client";
import { encode } from "next-auth/jwt";
import { scratchDb, stirlingSlug } from "./seed";

// The save bar is used by keyboard: on a phone the development server's own badge covers it.
// Editing an event page, publishing it, and getting a new event ready to sell.
const db = scratchDb();
const main = (page: Page) => page.locator("body");
test.use({ actionTimeout: 20_000 });
test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"))
);
test.afterAll(() => db.$disconnect());

async function check(page: Page, name: string) {
  await page.addStyleTag({ content: "* { transition: none !important }" });
  const { violations } = await new AxeBuilder({ page })
    .include("body")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((item) => `${item.id}: ${item.nodes[0].target}`)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOTS)
    await page.screenshot({
      path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`,
      fullPage: !name.endsWith("-screen"),
    });
}
async function signInAsAdmin(page: Page) {
  const email = `publisher-${randomUUID()}@events.example.test`;
  const user = await db.user.create({
    data: { email, role: "admin", firstName: "Sam", lastName: "Lee", emailVerified: new Date() },
  });
  const value = await encode({
    token: { id: user.id, sub: user.id, email, role: "admin", name: "Sam Lee" },
    secret: process.env.AUTH_SECRET!,
    salt: "authjs.session-token",
  });
  await page
    .context()
    .addCookies([{ name: "authjs.session-token", value, url: test.info().project.use.baseURL! }]);
}
async function event({
  eventKind = "day_retreat" as RetreatEventKind,
  status = "open" as "open" | "draft",
  published = true,
  pricePence = 4500,
} = {}) {
  const slug = `publishing-${randomUUID()}`;
  const title = "A Morning of Rest";
  const content = {
    schemaVersion: 1,
    title,
    shortDescription: "A quiet morning.",
    fullDescription: "Time to move gently and rest.",
    scheduleMarkdown: "## Morning\n\n- Gentle movement",
  };
  const experience = await db.retreatExperience.create({
    data: {
      slug,
      title,
      eventKind,
      draftContentJson: content,
      ...(published
        ? { publishedContentJson: content, publishedAt: new Date(), publishedRevision: 1 }
        : {}),
    },
  });
  const date = await db.retreatDate.create({
    data: {
      externalDateId: slug,
      experience: { connect: { id: experience.id } },
      retreatSlug: slug,
      retreatTitleSnapshot: title,
      retreatLocationSnapshot: "Stirling",
      retreatType: "in_person",
      eventKind,
      venueProfile: { connect: { venueSlug: "powis-house-test" } },
      startsAt: new Date("2027-05-15T09:00:00Z"),
      endsAt: new Date("2027-05-15T12:00:00Z"),
      capacity: 12,
      pricePence,
      depositAmountPence: pricePence,
      status,
      accommodationConfiguredAt: status === "open" ? new Date() : null,
      depositRules: { create: { depositType: "full_payment" } },
      inventoryPools: {
        create: { inventoryType: "ticket", name: "Event places", totalQuantity: 12 },
      },
    },
    include: { inventoryPools: true },
  });
  await db.retreatRoomOption.create({
    data: {
      retreatDateId: date.id,
      inventoryPoolId: date.inventoryPools[0].id,
      externalRoomOptionId: "standard",
      label: "Event place",
      roomType: "virtual",
      capacity: 12,
      availableSpots: 12,
      pricePence,
      ratePlans: { create: { guestCount: 1, totalPricePence: pricePence } },
    },
  });
  return { slug, experience, date };
}
const stored = (id: string) => db.retreatExperience.findUniqueOrThrow({ where: { id } });

test("the save bar always says whether the public page is up to date", async ({ page }) => {
  const { experience, slug } = await event();
  await signInAsAdmin(page);
  await page.goto(`/admin/retreats/experiences/${experience.id}`);
  const publish = main(page).getByRole("button", { name: "Publish changes" });
  const keep = main(page).getByRole("button", { name: "Save for later" });
  const header = page.locator(".app-page-header");
  await expect(header).toContainText("Everything here is live");
  await expect(publish).toBeDisabled();
  await check(page, "editor-live-screen");

  const intro = main(page).getByLabel("Short introduction");
  await intro.fill("Slow down for a morning");
  await expect(header).toContainText("You have changes that aren't live yet");
  // On screen without scrolling to the end of the page.
  await expect(publish).toBeInViewport();
  await expect(keep).toBeInViewport();
  await keep.press("Enter");
  await expect(main(page)).toContainText("Saved for later. The public page hasn't changed.");
  await expect(keep).toBeDisabled();
  await expect(publish).toBeEnabled();
  await expect(header).toContainText("You have changes that aren't live yet");
  await check(page, "editor-saved-screen");
  expect(await stored(experience.id)).toMatchObject({
    draftContentJson: { subtitle: "Slow down for a morning" },
    publishedRevision: 1,
  });

  // One button saves and publishes.
  await intro.fill("Slow down together");
  await publish.press("Enter");
  await expect(main(page)).toContainText("Your changes are live.");
  await expect(header).toContainText("Everything here is live");
  await expect(main(page).getByRole("link", { name: /^View the page/ })).toHaveAttribute(
    "href",
    `/retreats/${slug}`
  );
  await check(page, "editor-published-screen");
  const after = await stored(experience.id);
  expect(after.publishedContentJson).toMatchObject({ subtitle: "Slow down together" });
  expect(after.publishedRevision).toBe(after.revision);
});

test("a failed save publishes nothing, and leaving asks first", async ({ page }) => {
  const { experience } = await event();
  await signInAsAdmin(page);
  await page.goto(`/admin/retreats/experiences/${experience.id}`);
  let published = false;
  await page.route(`**/api/admin/retreats/experiences/${experience.id}/publish`, (route) => {
    published = true;
    return route.continue();
  });
  await page.route(`**/api/admin/retreats/experiences/${experience.id}`, (route) =>
    route.fulfill({
      status: 500,
      json: { success: false, error: { message: "Please try again." } },
    })
  );
  const intro = main(page).getByLabel("Short introduction");
  await intro.fill("Not lost");
  await main(page).getByRole("button", { name: "Publish changes" }).press("Enter");
  const alert = main(page).getByRole("alert").filter({ hasText: "Please try again." });
  await expect(alert).toBeInViewport();
  await expect(intro).toHaveValue("Not lost");
  expect(published).toBe(false);
  expect((await stored(experience.id)).publishedRevision).toBe(1);

  await main(page).getByRole("link", { name: "All event pages" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Leave without saving?");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(intro).toHaveValue("Not lost");
});

test("setting up a new event lists what's left, each linked to where it's done", async ({
  page,
}) => {
  const { experience, date } = await event({ status: "draft", published: false, pricePence: 0 });
  await signInAsAdmin(page);
  await page.goto(`/admin/retreats/${date.id}?view=setup`);
  const setup = main(page).getByRole("region", { name: "Get ready to open bookings" });
  await expect(setup).toContainText("2 things to finish before bookings can open");
  await expect(setup.getByRole("link", { name: "Publish the event page." })).toHaveAttribute(
    "href",
    `/admin/retreats/experiences/${experience.id}`
  );
  await expect(
    setup.getByRole("link", { name: /They're set to £0, which means free tickets/ })
  ).toHaveAttribute("href", `/admin/retreats/${date.id}?view=setup&step=rooms`);
  // A draft has no public page yet, and only one way in to its editor.
  await expect(main(page).getByRole("link", { name: "View public page" })).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: /event page/i })).toHaveCount(2);
  await expect(main(page).getByRole("button", { name: "Save places" })).toBeVisible();
  await check(page, "setup-draft");

  await page.goto(`/admin/retreats/${date.id}?view=setup&step=payment`);
  await expect(main(page)).toContainText("Full payment required");
  await expect(main(page)).not.toContainText("Single room supplement");
  await expect(main(page).getByLabel("Payment rule")).toHaveCount(0);
  await main(page).getByRole("button", { name: "Save payment rules" }).click();
  await expect
    .poll(() => db.retreatDepositRule.findMany({ where: { retreatDateId: date.id, active: true } }))
    .toMatchObject([{ depositType: "full_payment" }]);

  // Published before any date is on sale: nobody can see it yet, and it says so.
  await page.goto(`/admin/retreats/experiences/${experience.id}`);
  await main(page).getByRole("button", { name: "Publish page" }).press("Enter");
  await expect(main(page)).toContainText(
    "Published. Visitors will see this page once bookings open for a date."
  );
  await expect(main(page).getByRole("link", { name: /^View (the )?page/ })).toHaveCount(0);
});

test("an open event links to its public page, which leaves out empty sections", async ({
  page,
}) => {
  const { date, slug } = await event();
  await signInAsAdmin(page);
  await page.goto(`/admin/retreats/${date.id}`);
  await expect(main(page).getByRole("link", { name: "View public page" })).toHaveAttribute(
    "href",
    `/retreats/${slug}?date=${slug}`
  );
  await page.goto(`/retreats/${slug}`);
  await expect(main(page).getByRole("heading", { level: 1 })).toHaveText("A Morning of Rest");
  await expect(main(page).locator("#included")).toHaveCount(0);
  await expect(main(page).locator('a[href="#included"]')).toHaveCount(0);
  await expect(main(page)).not.toContainText("Getting there");
  await check(page, "public-without-empty-sections");
});

test("rooms are listed in number order", async ({ page }) => {
  const { id } = await db.retreatDate.findFirstOrThrow({ where: { retreatSlug: stirlingSlug } });
  await signInAsAdmin(page);
  await page.goto(`/admin/retreats/${id}?view=delivery`);
  const rooms = main(page)
    .getByLabel("Room occupancy")
    .getByRole("heading", { name: /^Room \d+$/ });
  await expect(rooms).toHaveText(Array.from({ length: 20 }, (_, index) => `Room ${index + 1}`));
});
