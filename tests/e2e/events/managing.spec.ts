import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { RetreatEventKind } from "@prisma/client";
import { encode } from "next-auth/jwt";
import { scratchDb } from "./seed";

// Getting ready for an event, and looking after one that is already open.
const db = scratchDb();
const unique = (name: string) => `${name}-${randomUUID()}`;
// My Studio, the admin pages and the public site each have their own layout.
const main = (page: Page) => page.locator("body");
test.use({ actionTimeout: 20_000 });

test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"))
);
test.afterAll(() => db.$disconnect());

/** Checks a screen and, when SHOTS names a folder, keeps a picture of it for review. */
async function check(page: Page, name: string) {
  // Colours are checked once settled, not part-way through a button becoming available.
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
      fullPage: true,
    });
}
async function signIn(page: Page, role: "student" | "admin", name: string) {
  const email = `${unique(name)}@events.example.test`;
  const user = await db.user.create({
    data: { email, role, firstName: "Sam", lastName: "Lee", emailVerified: new Date() },
  });
  const value = await encode({
    token: { id: user.id, sub: user.id, email, role, name: "Sam Lee" },
    secret: process.env.AUTH_SECRET!,
    salt: "authjs.session-token",
  });
  await page.context().clearCookies();
  await page
    .context()
    .addCookies([{ name: "authjs.session-token", value, url: test.info().project.use.baseURL! }]);
  return user;
}
async function event(eventKind: RetreatEventKind, data: object = {}) {
  const id = unique("managed");
  const online = eventKind === "online_workshop";
  return db.retreatDate.create({
    data: {
      externalDateId: id,
      retreatSlug: id,
      retreatTitleSnapshot: "Move and Rest",
      retreatLocationSnapshot: online ? "Online" : "Meadow House, Powys",
      retreatType: online ? "online" : "in_person",
      eventKind,
      startsAt: new Date("2027-05-15T09:00:00Z"),
      endsAt: new Date("2027-05-15T11:00:00Z"),
      capacity: 12,
      pricePence: 3500,
      depositAmountPence: 3500,
      status: "open",
      roomOptions: {
        create: {
          externalRoomOptionId: "standard",
          label: "Workshop place",
          roomType: "virtual",
          capacity: 12,
          availableSpots: 12,
          pricePence: 3500,
          ratePlans: { create: { guestCount: 1, totalPricePence: 3500 } },
        },
      },
      ...data,
    },
    include: { roomOptions: true },
  });
}
async function book(
  date: Awaited<ReturnType<typeof event>>,
  person: { id?: string; email: string }
) {
  return db.retreatBooking.create({
    data: {
      retreatDateId: date.id,
      roomOptionId: date.roomOptions[0].id,
      purchaserFirstName: "Sam",
      purchaserLastName: "Lee",
      purchaserEmail: person.email,
      purchaserUserId: person.id,
      attendeeFirstName: "Sam",
      attendeeLastName: "Lee",
      attendeeEmail: person.email,
      attendeeUserId: person.id,
      phone: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      totalPricePence: 3500,
      depositAmountPence: 3500,
      depositPaidPence: 3500,
      balanceAmountPence: 0,
      bookingStatus: "paid_in_full",
      paymentStatus: "paid_in_full",
      acceptedTermsVersion: "1",
      attendees: {
        create: {
          isPrimary: true,
          firstName: "Sam",
          lastName: "Lee",
          displayName: "Sam Lee",
          email: person.email,
          userId: person.id,
          status: person.id ? "claimed" : "pending_claim",
        },
      },
    },
  });
}
const emailsTo = async (toEmail: string, templateKey: string) =>
  db.emailDelivery.count({ where: { toEmail, templateKey } });

test("one checklist takes someone from booking to being cleared", async ({ page }) => {
  const date = await event("online_workshop");
  const user = await signIn(page, "student", "attendee");
  const booking = await book(date, user);

  // The older addresses, still in emails already sent, lead to the same page.
  await page.goto(`/dashboard/retreats/${booking.id}/setup`);
  await expect(page).toHaveURL(/\/dashboard\/retreats\/registration\//);
  const checklist = main(page).getByRole("region", { name: "Your checklist" });
  await expect(checklist).toContainText("Available once the steps above are done");
  await check(page, "checklist-start");

  await main(page).getByLabel("Date of birth").fill("1990-01-01");
  for (const box of await main(page).getByRole("checkbox").all()) await box.check();
  await main(page).getByRole("button", { name: "Save account details" }).click();
  await completeHealthProfile(page);

  await expect(checklist).toContainText("Confirm your information below");
  await check(page, "checklist-health");
  const confirm = main(page).getByRole("button", { name: /^Confirm health information/ });
  for (const box of await main(page).locator("form input[type=checkbox]").all()) await box.check();
  await confirm.click();
  await expect(main(page)).toContainText("Your health check is saved.");
  await expect(checklist).toContainText("Waiting for Shruti");
  await expect(main(page)).not.toContainText("You're ready to join");
  await check(page, "checklist-waiting");

  const url = page.url();
  await signIn(page, "admin", "coach");
  await page.goto(`/admin/retreats/${date.id}/clearance`);
  const clear = main(page).getByRole("button", { name: "Clear everyone with nothing to declare" });
  await expect(clear).toBeVisible();
  await check(page, "admin-clearance");
  await clear.click();
  await expect.poll(() => emailsTo(user.email, "event-clearance-decision")).toBe(1);

  await page.context().clearCookies();
  const value = await encode({
    token: { id: user.id, sub: user.id, email: user.email, role: "student", name: "Sam Lee" },
    secret: process.env.AUTH_SECRET!,
    salt: "authjs.session-token",
  });
  await page
    .context()
    .addCookies([{ name: "authjs.session-token", value, url: test.info().project.use.baseURL! }]);
  await page.goto(url);
  await expect(main(page).getByRole("heading", { name: "You're ready to join" })).toBeVisible();
  await check(page, "checklist-ready");
});

async function completeHealthProfile(page: Page) {
  await main(page).getByRole("button", { name: "Review or update health questionnaire" }).click();
  await main(page).getByLabel("Nothing relevant to share right now.").check();
  await main(page)
    .getByLabel(/^I explicitly consent to Shruti Turner using the health information/)
    .check();
  await main(page).getByRole("button", { name: "Save Health Profile" }).click();
  await expect(
    main(page).getByRole("button", { name: /^Confirm health information/ })
  ).toBeEnabled();
}

test("Shruti can message everyone, move an event and change its offer", async ({ page }) => {
  const date = await event("in_person_workshop");
  const guest = `${unique("guest")}@events.example.test`;
  await book(date, { email: guest });
  await signIn(page, "admin", "coach");
  await page.goto(`/admin/retreats/${date.id}?view=manage`);

  await main(page).getByLabel("Subject").fill("What to bring");
  await main(page).getByLabel("Message", { exact: true }).fill("Please bring a mat.\n\nAnd water.");
  await check(page, "admin-manage");
  await main(page).getByRole("button", { name: "Review and send" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Send to 1 person?");
  await check(page, "admin-message-confirm");
  // Said straight away, even while the page is slow to refresh. Otherwise it might be sent twice.
  let refresh = () => {};
  const held = new Promise<void>((resolve) => (refresh = resolve));
  await page.route(/\/api\/admin\/retreats\/[^/]+(\/manage)?$/, async (route) => {
    await held;
    await route.continue();
  });
  await dialog.getByRole("button", { name: "Send message" }).click();
  await expect(main(page)).toContainText("Your message is being sent to 1 person.");
  refresh();
  await expect.poll(() => emailsTo(guest, "event-message")).toBe(1);
  await expect(main(page)).toContainText("sent to 1 person");

  await main(page).getByLabel("Starts").fill("2027-05-22T14:00");
  await main(page).getByLabel("Ends", { exact: true }).fill("2027-05-22T16:00");
  await main(page).getByRole("button", { name: "Review the change" }).click();
  await expect(dialog).toContainText("14:00-16:00 22nd May 2027");
  await expect(dialog).toContainText("1 person will be emailed");
  await check(page, "admin-reschedule-confirm");
  expect((await db.retreatDate.findUniqueOrThrow({ where: { id: date.id } })).startsAt).toEqual(
    date.startsAt
  );
  await dialog.getByRole("button", { name: "Move and email everyone" }).click();
  await expect(main(page)).toContainText("Moved to 14:00-16:00 22nd May 2027");
  await expect.poll(() => emailsTo(guest, "event-rescheduled")).toBe(1);

  await main(page).getByLabel("Places", { exact: true }).fill("20");
  await main(page)
    .getByLabel(/total price/)
    .fill("42.50");
  await main(page)
    .getByLabel(/^Close bookings early/)
    .fill("2027-05-21T18:00");
  await main(page).getByRole("button", { name: "Save changes" }).click();
  await expect(main(page)).toContainText("Saved.");
  expect(await db.retreatDate.findUniqueOrThrow({ where: { id: date.id } })).toMatchObject({
    startsAt: new Date("2027-05-22T13:00:00Z"),
    capacity: 20,
    pricePence: 4250,
    bookingClosesAt: new Date("2027-05-21T17:00:00Z"),
  });
});

test("a gift buyer can correct the address and send it again", async ({ page }) => {
  const date = await event("in_person_workshop");
  const buyer = await signIn(page, "student", "gift-buyer");
  const right = `${unique("right")}@events.example.test`;
  const gift = await db.giftPurchase.create({
    data: {
      type: "retreat",
      status: "purchased",
      deliveryTarget: "recipient",
      code: unique("GIFT"),
      productSlug: date.retreatSlug,
      productTitleSnapshot: "Move and Rest",
      purchaserUserId: buyer.id,
      purchaserFirstName: "Sam",
      purchaserLastName: "Lee",
      purchaserEmail: buyer.email,
      recipientFirstName: "Robin",
      recipientLastName: "Hill",
      recipientEmail: "wrong@events.example.test",
      retreatDateId: date.id,
      totalPaidPence: 3500,
      currency: "GBP",
      purchasedAt: new Date(),
      deliveryEmailSentAt: new Date(Date.now() - 86400000),
    },
  });
  await page.goto("/dashboard/retreats");
  // New members accept the terms before anything else in My Studio.
  await main(page)
    .getByRole("checkbox", { name: /Terms & Conditions/ })
    .check();
  await main(page)
    .getByRole("checkbox", { name: /Liability Waiver/ })
    .check();
  await main(page).getByRole("button", { name: "Accept & Continue" }).click();
  await main(page).getByRole("button", { name: "Resend or change email" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Recipient’s email address").fill(right);
  await check(page, "gift-resend");
  await dialog.getByRole("button", { name: "Send gift" }).click();
  await expect(main(page)).toContainText(`Gift sent to ${right}.`);
  await expect(main(page)).toContainText(`Robin Hill (${right})`);
  await expect.poll(() => emailsTo(right, "gift-delivery")).toBe(1);

  await db.giftPurchase.update({
    where: { id: gift.id },
    data: { status: "redeemed", redeemedAt: new Date("2027-01-10T12:00:00Z") },
  });
  await page.reload();
  await expect(main(page)).toContainText("Robin Hill redeemed this gift on 10 January 2027.");
  await expect(main(page).getByRole("button", { name: "Resend or change email" })).toHaveCount(0);
  await check(page, "gift-redeemed");
});

test("a closed event says so and offers a way on", async ({ page }) => {
  const date = await event("in_person_workshop", { status: "closed" });
  await page.goto(`/retreats/${date.retreatSlug}`);
  await expect(main(page).getByRole("heading", { level: 1 })).toHaveText("Move and Rest");
  await expect(main(page)).toContainText("Bookings are closed");
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
  await check(page, "closed-event");
});
