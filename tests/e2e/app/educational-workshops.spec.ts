import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { db } from "../helpers/db";
import { signInAdminFixture } from "../helpers/admin-login";
import { parseRetreatExperienceContent } from "../../../src/lib/retreats/experience-schema";

const expectAccessible = async (page: Page, selector: string) =>
  expect(
    (
      await new AxeBuilder({ page })
        .include(selector)
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze()
    ).violations
  ).toEqual([]);

test("an educational workshop is set up, described to buyers and repeated", async ({ page }) => {
  test.setTimeout(240_000);
  const key = randomUUID();
  const email = `e2e-educational-${key}@example.com`;
  const askerEmail = `e2e-educational-asker-${key}@example.com`;
  const slug = `e2e-educational-${key}`;
  const title = `Sleep and stress ${key}`;
  const content = parseRetreatExperienceContent({
    title,
    shortDescription: "A live talk.",
    fullDescription: "A live talk about sleep and stress.",
    scheduleMarkdown: "- Talk\n- Questions",
    eventPage: {},
  });
  const admin = await db.user.create({ data: { email, role: "admin", emailVerified: new Date() } });
  const experience = await db.retreatExperience.create({
    data: {
      slug,
      title,
      eventKind: "online_workshop",
      draftContentJson: content,
      publishedContentJson: content,
      publishedAt: new Date(),
      publishedRevision: 1,
    },
  });
  const createDate = (day: string, educationalFeatures: boolean) =>
    db.retreatDate.create({
      data: {
        externalDateId: `${slug}-${day}`,
        retreatSlug: slug,
        retreatTitleSnapshot: title,
        retreatLocationSnapshot: "Online",
        retreatType: "online",
        eventKind: "online_workshop",
        experienceId: experience.id,
        educationalFeatures,
        requiresOfferingClearance: !educationalFeatures,
        isRecorded: educationalFeatures,
        replayAccessDurationDays: 14,
        captionsEnabled: educationalFeatures,
        startsAt: new Date(`${day}T18:00:00Z`),
        endsAt: new Date(`${day}T20:00:00Z`),
        capacity: 50,
        status: "open",
        pricePence: 2500,
        depositAmountPence: 2500,
        payInFullDiscountEnabled: false,
        depositRules: { create: { depositType: "full_payment" } },
        roomOptions: {
          create: {
            externalRoomOptionId: "live-workshop-ticket",
            label: "Live workshop ticket",
            roomType: "virtual",
            bookingUnit: "online_live_place",
            capacity: 50,
            availableSpots: 50,
            pricePence: 2500,
            ratePlans: { create: { guestCount: 1, totalPricePence: 2500 } },
          },
        },
      },
    });
  const workshop = await createDate("2099-06-10", true);
  const ordinary = await createDate("2099-06-17", false);

  try {
    await signInAdminFixture(page, email, `/admin/retreats/${workshop.id}?section=setup`);
    const panel = page.getByRole("region", { name: "Workshop settings" });
    await expect(panel.getByLabel("Tickets for sale")).toHaveValue("50");
    await expectAccessible(page, 'section[aria-labelledby="workshop-settings-heading"]');
    await panel.getByRole("button", { name: "Fill the room (196)" }).click();
    await expect(panel.getByLabel("Tickets for sale")).toHaveValue("196");
    await panel.getByLabel("Tickets for sale").fill("80");
    await panel.getByLabel("Replay access (days)").fill("21");
    await panel.getByRole("switch", { name: "Live captions" }).press("Space");
    await panel.getByLabel("People on each page").fill("");
    await panel.getByRole("button", { name: "Save settings" }).click();
    await expect(panel.getByText("Settings saved.")).toBeVisible();
    expect(await db.retreatDate.findUniqueOrThrow({ where: { id: workshop.id } })).toMatchObject({
      capacity: 80,
      replayAccessDurationDays: 21,
      captionsEnabled: false,
      peoplePerPage: null,
    });

    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/retreats/${slug}?date=${workshop.externalDateId}`);
      await expect(
        page.getByText("You can watch the replay for 21 days after it is published.").first()
      ).toBeVisible();
      await page.goto(
        `/retreats/${slug}/checkout?date=${workshop.externalDateId}&room=live-workshop-ticket`
      );
      const summary = page.getByRole("region", { name: title });
      await expect(summary.getByText("This workshop will be recorded.")).toBeVisible();
      await expect(summary.getByText("Live captions won't be available.")).toBeVisible();
      await expectAccessible(page, 'section[aria-labelledby="workshop-booking-summary"]');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      ).toBeLessThanOrEqual(0);
    }

    // Helpers and questions.
    const asker = await db.user.create({
      data: { email: askerEmail, firstName: "Asha", emailVerified: new Date() },
    });
    await db.workshopQuestion.create({
      data: { retreatDateId: workshop.id, askerUserId: asker.id, text: "Does caffeine matter?" },
    });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/admin/retreats/${workshop.id}?section=delivery`);
      await expect(page.getByText("Does caffeine matter?")).toBeVisible();
      await expectAccessible(page, 'section[aria-labelledby="helpers-heading"]');
      await expectAccessible(page, 'section[aria-labelledby="questions-heading"]');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      ).toBeLessThanOrEqual(0);
    }
    const helpers = page.getByRole("region", { name: "Helpers" });
    await helpers.getByLabel("Helper’s email address").fill(`nobody-${key}@example.com`);
    await helpers.getByRole("button", { name: "Add helper" }).click();
    await expect(helpers.getByRole("alert")).toContainText("Nobody with a confirmed account");
    await helpers.getByLabel("Helper’s email address").fill(askerEmail);
    await helpers.getByLabel("Helper’s email address").press("Enter");
    await expect(helpers.getByRole("status")).toContainText("Helper added.");
    if (process.env.LIVE_TEACHING_PICTURES)
      await page.screenshot({
        path: `${process.env.LIVE_TEACHING_PICTURES}/7-admin.png`,
        fullPage: true,
      });
    await helpers.getByRole("button", { name: "Remove Asha as a helper" }).click();
    await expect(helpers.getByText("No helpers yet.")).toBeVisible();

    const questions = page.getByRole("region", { name: "Questions", exact: true });
    await questions.getByRole("button", { name: "Write an answer" }).click();
    await questions.getByLabel("Answer", { exact: true }).fill("Yes, avoid it after lunch.");
    await questions.getByRole("button", { name: "Save for the asker only" }).click();
    // The development server builds this address the first time it is used.
    await expect(questions.getByText("No unanswered questions.")).toBeVisible({ timeout: 60_000 });
    expect(
      await db.workshopQuestion.findFirstOrThrow({ where: { retreatDateId: workshop.id } })
    ).toMatchObject({
      status: "answered",
      answer: "Yes, avoid it after lunch.",
      sharedAt: null,
    });
    const download = page.waitForEvent("download");
    await questions.getByRole("link", { name: "Download as a spreadsheet" }).click();
    expect((await download).suggestedFilename()).toBe(`${slug}-questions.csv`);

    // An existing workshop has none of this.
    await page.goto(`/admin/retreats/${ordinary.id}?section=delivery`);
    await expect(page.getByText("Live video room", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Helpers" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Questions", exact: true })).toHaveCount(0);
    expect(
      (
        await page.request.patch(`/api/retreats/host/${ordinary.id}/teaching`, {
          data: { attendeesMayUnmute: false },
        })
      ).status()
    ).toBe(404);
    await page.goto(`/admin/retreats/${ordinary.id}?section=setup`);
    await expect(page.getByRole("heading", { name: "Published event setup" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Workshop settings" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Duplicate workshop" })).toHaveCount(0);
    const refused = await page.request.put(
      `/api/admin/retreats/${ordinary.id}/educational-settings`,
      {
        data: {
          capacity: 10,
          isRecorded: true,
          replayAccessDurationDays: 7,
          chatEnabled: true,
          includesExercise: false,
          recordingAutoStart: true,
          attendeesMayUnmute: false,
          captionsEnabled: true,
          qaEnabled: true,
          reservedPlaces: 4,
          peoplePerPage: 12,
        },
      }
    );
    expect(refused.status()).toBe(409);

    await page.goto(`/admin/retreats/${workshop.id}`);
    await page.getByRole("button", { name: "Duplicate workshop" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/New start time/).fill("2099-09-10T19:00");
    await expectAccessible(page, '[role="dialog"]');
    await dialog.getByRole("button", { name: "Create draft" }).click();
    await page.waitForURL((url) => !url.pathname.endsWith(workshop.id));
    const copy = await db.retreatDate.findFirstOrThrow({
      where: { experienceId: experience.id, status: "draft" },
    });
    expect(copy).toMatchObject({ educationalFeatures: true, capacity: 80, captionsEnabled: false });
    expect(copy.startsAt.toISOString()).toBe("2099-09-10T18:00:00.000Z");

    await page.goto("/admin/retreats/formats");
    await expect(page.getByLabel("Includes exercise").first()).toBeVisible();
    await expectAccessible(page, "main");
    await page.goto("/admin/business?tab=settings");
    await page.getByRole("button", { name: "Site settings" }).click();
    await expect(page.getByLabel("Largest live room")).toHaveValue("200");
  } finally {
    await db.adminEventCreation.deleteMany({ where: { actorUserId: admin.id } });
    await db.retreatDate.deleteMany({ where: { experienceId: experience.id } });
    await db.retreatExperience.delete({ where: { id: experience.id } });
    await db.authChallenge.deleteMany({ where: { email } });
    await db.adminActionLog.deleteMany({ where: { actorUserId: admin.id } });
    await db.user.delete({ where: { id: admin.id } });
    await db.user.deleteMany({ where: { email: askerEmail } });
  }
});
