import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  CURRENT_HEALTH_DATA_CONSENT_VERSION,
  CURRENT_HEALTH_WAIVER_VERSION,
  CURRENT_TERMS_VERSION,
} from "@/data/legal-documents";
import { db } from "../helpers/db";
import { signInAdminFixture } from "../helpers/admin-login";

const PREFIX = "totals-e2e-";
const DAY = 86_400_000;

test.afterAll(async () => {
  const mine = { startsWith: PREFIX };
  await db.eventTotal.deleteMany({ where: { retreatDateId: mine } });
  await db.yearTotal.deleteMany({ where: { year: 2020 } });
  await db.retreatBooking.deleteMany({ where: { retreatDate: { retreatSlug: mine } } });
  await db.retreatDate.deleteMany({ where: { retreatSlug: mine } });
  await db.adminActionLog.deleteMany({ where: { actor: { email: mine } } });
  await db.user.deleteMany({ where: { email: mine } });
});

for (const [device, width] of [
  ["a laptop", 1280],
  ["a phone", 390],
] as const)
  test(`Shruti sees the totals and says who came on ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const admin = `${PREFIX}${randomUUID()}@example.test`;
    await db.user.create({
      data: { email: admin, role: "owner_admin", emailVerified: new Date() },
    });
    const slug = `${PREFIX}${randomUUID()}`;
    const title = `Day of rest ${slug.slice(-6)}`;
    const ended = new Date(Date.now() - DAY);
    const event = await db.retreatDate.create({
      data: {
        externalDateId: slug,
        retreatSlug: slug,
        retreatTitleSnapshot: title,
        retreatLocationSnapshot: "Stirling",
        startsAt: ended,
        endsAt: ended,
        capacity: 10,
        pricePence: 1000,
        depositAmountPence: 1000,
        status: "open",
        eventKind: "day_retreat",
      },
    });
    const guest = { firstName: "Robin", lastName: "Vale", email: `${slug}@example.test` };
    const booking = await db.retreatBooking.create({
      data: {
        retreatDateId: event.id,
        purchaserFirstName: guest.firstName,
        purchaserLastName: guest.lastName,
        purchaserEmail: guest.email,
        attendeeFirstName: guest.firstName,
        attendeeLastName: guest.lastName,
        attendeeEmail: guest.email,
        phone: "",
        emergencyContactName: "",
        emergencyContactPhone: "",
        totalPricePence: 1000,
        depositAmountPence: 1000,
        balanceAmountPence: 0,
        bookingStatus: "paid_in_full",
        attendees: { create: { ...guest, displayName: "Robin", isPrimary: true } },
      },
    });
    const total = { service: "day_retreat", startsAt: new Date("2020-05-01"), healthAsked: true };
    await db.eventTotal.createMany({
      data: [
        { ...total, title: "Large day", attended: 14, withCondition: 6 },
        { ...total, title: "Small day", attended: 6, withCondition: null },
        { ...total, title: "Tiny day", attended: null, withCondition: null },
      ].map((row) => ({ ...row, fromLiveRoom: false, retreatDateId: `${PREFIX}${randomUUID()}` })),
    });
    await db.yearTotal.createMany({
      data: [
        {
          year: 2020,
          service: "day_retreat",
          people: 20,
          healthAsked: true,
          conditionsJson: { asthma: 7, knee_pain_injury: 9 },
        },
        { year: 2020, service: "talk", people: null, healthAsked: false, conditionsJson: {} },
      ],
      skipDuplicates: true,
    });

    await signInAdminFixture(page, admin, "/admin/totals");
    await expect(
      page.getByText("14 attended, from confirmed places, 6 with").first()
    ).toBeVisible();
    await expect(
      page.getByText("6 attended, from confirmed places. Health total").first()
    ).toBeVisible();
    await expect(page.getByText("Fewer than 5 attended").first()).toBeVisible();
    await expect(page.getByText("Knee pain or injury")).toBeVisible();

    const came = page
      .getByRole("group", { name: `Who came to ${title}?` })
      .getByLabel("Robin Vale");
    await expect(came).toBeChecked();
    await came.uncheck();
    await expect
      .poll(async () => {
        const row = await db.retreatAttendee.findFirst({ where: { bookingId: booking.id } });
        return Boolean(row?.didNotAttendAt);
      })
      .toBe(true);

    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(wide).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath("page.png"), fullPage: true });
  });

test("someone chooses to be counted, and changes their mind", async ({ page }) => {
  const email = `${PREFIX}${randomUUID()}@example.test`;
  const user = await db.user.create({
    data: {
      email,
      emailVerified: new Date(),
      firstName: "Robin",
      lastName: "Vale",
      dob: new Date("1985-05-05"),
      hasAgreedToTerms: true,
      termsAgreedAt: new Date(),
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      hasAgreedToHealth: true,
      healthAgreedAt: new Date(),
      acceptedHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
      hasConsentedToHealthData: true,
      healthDataConsentedAt: new Date(),
      acceptedHealthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
      healthProfile: { create: { declarationStatus: "none_declared" } },
    },
  });
  const answers = async () =>
    (
      await db.consentChoice.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } })
    ).map(({ agreed }) => agreed);
  await signInAdminFixture(page, email, "/dashboard/health");
  const box = page.getByRole("checkbox", { name: /anonymous statistics/ });
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(page.getByText("Saved. Thank you.")).toBeVisible();
  await box.click();
  await expect(page.getByText("We won't count your health information")).toBeVisible();
  expect(await answers()).toEqual([true, false]);
  const { violations } = await new AxeBuilder({ page })
    .include('section[aria-labelledby="statistics-choice"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("choice.png"), fullPage: true });
});
