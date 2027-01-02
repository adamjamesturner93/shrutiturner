import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { db } from "../helpers/db";
import { signInAdminFixture } from "../helpers/admin-login";
import { CURRENT_TERMS_VERSION } from "../../../src/data/legal-documents";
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
  test.setTimeout(360_000);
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
    included: ["A copy of the slides"],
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
    // The first save also waits for the development server to build the route.
    await expect(panel.getByText("Settings saved.")).toBeVisible({ timeout: 60_000 });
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
      await expect(page.getByRole("heading", { name: "What you'll get" })).toBeVisible();
      await expect(page.getByText("offer movement that can adapt")).toHaveCount(0);
      if (process.env.LIVE_TEACHING_PICTURES)
        await page.screenshot({
          path: `${process.env.LIVE_TEACHING_PICTURES}/13-public-${width}.png`,
          fullPage: true,
        });
      await page.goto(
        `/retreats/${slug}/checkout?date=${workshop.externalDateId}&room=live-workshop-ticket`
      );
      const summary = page.getByRole("region", { name: title });
      await expect(summary.getByText("your voice will be in the replay")).toBeVisible();
      await expect(summary.getByText("Live captions won't be available.")).toBeVisible();
      await expect(page.getByText("There's no exercise").first()).toBeVisible();
      await expect(page.getByText(/date of birth|health profile/)).toHaveCount(0);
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
      await expect(page.getByText("Does caffeine matter?")).toBeVisible({ timeout: 60_000 });
      await expectAccessible(page, 'section[aria-labelledby="helpers-heading"]');
      await expectAccessible(page, 'section[aria-labelledby="questions-heading"]');
      await expectAccessible(page, 'section[aria-labelledby="files-heading"]');
      await expectAccessible(page, 'section[aria-labelledby="replay-heading"]');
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
    await expect(page.getByRole("region", { name: /^(Helpers|Files|Replay)$/ })).toHaveCount(0);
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

test("someone who booked finds their replay and files, and an ordinary workshop has neither", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const key = randomUUID();
  const email = `e2e-replay-${key}@example.com`;
  const user = await db.user.create({
    data: {
      email,
      firstName: "Asha",
      lastName: "Khan",
      emailVerified: new Date(),
      // Hasn't accepted the exercise waiver, which a talk must never ask for.
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      hasAgreedToTerms: true,
    },
  });
  const day = 86_400_000;
  const createPast = async (educationalFeatures: boolean) => {
    const event = await db.retreatDate.create({
      data: {
        externalDateId: `e2e-replay-${educationalFeatures}-${key}`,
        retreatSlug: `e2e-replay-${key}`,
        retreatTitleSnapshot: educationalFeatures ? `Sleep talk ${key}` : `Ordinary class ${key}`,
        retreatLocationSnapshot: "Online",
        retreatType: "online",
        eventKind: "online_workshop",
        educationalFeatures,
        requiresOfferingClearance: !educationalFeatures,
        isRecorded: true,
        replayAccessDurationDays: 30,
        startsAt: new Date(Date.now() - 2 * day),
        endsAt: new Date(Date.now() - 2 * day + 3_600_000),
        capacity: 10,
        status: "completed",
        liveRoomState: "ended",
        pricePence: 1000,
        depositAmountPence: 1000,
        replayAssets: { create: { resourceType: "retreat_date", status: "ready" } },
      },
      include: { replayAssets: true },
    });
    const booking = await db.retreatBooking.create({
      data: {
        retreatDateId: event.id,
        purchaserUserId: user.id,
        attendeeUserId: user.id,
        purchaserFirstName: "Asha",
        purchaserLastName: "Khan",
        purchaserEmail: email,
        attendeeFirstName: "Asha",
        attendeeLastName: "Khan",
        attendeeEmail: email,
        phone: "",
        emergencyContactName: "",
        emergencyContactPhone: "",
        totalPricePence: 1000,
        depositAmountPence: 1000,
        balanceAmountPence: 0,
        paymentStatus: "paid_in_full",
        bookingStatus: "paid_in_full",
        onlineAccessEntitlements: {
          create: {
            retreatDateId: event.id,
            userId: user.id,
            attendeeEmail: email,
            accessType: "live_and_replay",
            liveAccessEnabled: true,
          },
        },
      },
    });
    return { event, booking };
  };
  const workshop = await createPast(true);
  const ordinary = await createPast(false);
  await db.retreatDate.update({
    where: { id: workshop.event.id },
    data: {
      replayPublishedAt: new Date(),
      publishedReplayAssetId: workshop.event.replayAssets[0].id,
    },
  });
  const media = await db.mediaFile.create({
    data: {
      pathname: `workshops/${workshop.event.id}/${key}/slides.pdf`,
      fileName: "slides.pdf",
      contentType: "application/pdf",
      sizeBytes: 2_400_000,
      uploadedAt: new Date(),
      resources: {
        create: { retreatDateId: workshop.event.id, title: "Slides", release: "after_event" },
      },
    },
  });
  try {
    await signInAdminFixture(page, email, "/dashboard/events");
    const replays = page.getByRole("region", { name: "Replays to watch" });
    await expect(replays.getByRole("heading", { level: 3 })).toHaveCount(1, { timeout: 60_000 });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectAccessible(page, 'section[aria-labelledby="replays-title"]');
      if (process.env.LIVE_TEACHING_PICTURES)
        await page.screenshot({
          path: `${process.env.LIVE_TEACHING_PICTURES}/11-my-events-${width}.png`,
          fullPage: true,
        });
    }
    await replays.getByRole("link", { name: /Watch replay/ }).click();
    await expect(page.getByRole("button", { name: "Watch replay" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole("link", { name: /Slides/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Legal Agreements Required" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Join workshop/ })).toHaveCount(0);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectAccessible(page, 'section[aria-labelledby="workshop-replay"]');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      ).toBeLessThanOrEqual(0);
      if (process.env.LIVE_TEACHING_PICTURES)
        await page.screenshot({
          path: `${process.env.LIVE_TEACHING_PICTURES}/12-booking-${width}.png`,
          fullPage: true,
        });
    }

    await page.goto(`/dashboard/retreats/${workshop.booking.id}/live`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "Legal Agreements Required" })).toHaveCount(0);

    await page.goto(`/dashboard/retreats/${ordinary.booking.id}`);
    await expect(page.getByRole("heading", { name: "Legal Agreements Required" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Join workshop/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Files" })).toHaveCount(0);
    const status = async (path: string) => (await page.request.get(path)).status();
    expect(await status(`/api/me/workshops/${ordinary.booking.id}`)).toBe(404);
    expect(await status(`/api/admin/retreats/${workshop.event.id}/workshop-replay`)).toBe(403);
    expect(await status(`/api/admin/retreats/${workshop.event.id}/files`)).toBe(403);
    await page.context().clearCookies();
    expect(await status(`/api/me/workshops/${workshop.booking.id}/replay`)).toBe(401);
  } finally {
    const events = { in: [workshop.event.id, ordinary.event.id] };
    await db.retreatBooking.deleteMany({ where: { retreatDateId: events } });
    await db.retreatDate.deleteMany({ where: { id: events } });
    await db.mediaFile.delete({ where: { id: media.id } });
    await db.authChallenge.deleteMany({ where: { email } });
    await db.user.delete({ where: { id: user.id } });
  }
});

test("a talk's recording, captions and exercise are chosen while creating it", async ({ page }) => {
  test.setTimeout(240_000);
  const key = randomUUID();
  const email = `e2e-create-talk-${key}@example.com`;
  const title = `Better sleep ${key}`;
  const formatId = "format_educational_workshop";
  const admin = await db.user.create({ data: { email, role: "admin", emailVerified: new Date() } });
  const { active } = await db.retreatFormatPreset.findUniqueOrThrow({ where: { id: formatId } });
  await db.retreatFormatPreset.update({ where: { id: formatId }, data: { active: true } });
  try {
    await signInAdminFixture(page, email, "/admin/retreats/new");
    const next = page.getByRole("button", { name: "Continue" });
    await page.getByLabel("Saved format", { exact: true }).selectOption(formatId);
    await next.click();
    await page.getByLabel("Event title").fill(title);
    await page.getByLabel("About you, for this topic").fill("I've taught sleep for ten years.");
    await next.click();
    await page.getByLabel("Start / arrival").fill("2099-05-10T18:00");
    await page.getByLabel("Starting price (£)").fill("25");
    await page.getByRole("switch", { name: "Live captions" }).press("Space");
    await page.getByLabel("Replay access (days)").fill("400");
    await next.click();
    await expect(page.getByRole("alert").first()).toContainText("between 1 and 365 days");
    await page.getByLabel("Replay access (days)").fill("60");
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectAccessible(page, "main");
      if (process.env.LIVE_TEACHING_PICTURES)
        await page.screenshot({
          path: `${process.env.LIVE_TEACHING_PICTURES}/14-create-${width}.png`,
          fullPage: true,
        });
    }
    await next.click();
    await expect(page.getByText("None. Nobody is asked about their health.")).toBeVisible();
    await expect(page.getByText("watch the replay for 60 days")).toBeVisible();
    await expect(page.getByText("Live captions won't be available.")).toBeVisible();
    await expectAccessible(page, "main");
    if (process.env.LIVE_TEACHING_PICTURES)
      await page.screenshot({
        path: `${process.env.LIVE_TEACHING_PICTURES}/15-create-review.png`,
        fullPage: true,
      });
    await page.getByRole("button", { name: "Create draft and continue" }).click();
    await page.waitForURL(/section=setup/, { timeout: 60_000 });
    const created = await db.retreatDate.findFirstOrThrow({
      where: { retreatTitleSnapshot: title },
      include: { experience: true },
    });
    expect(created).toMatchObject({
      requiresOfferingClearance: false,
      captionsEnabled: false,
      isRecorded: true,
      replayAccessDurationDays: 60,
      pricePence: 2500,
    });
    expect(created.experience?.draftContentJson).toMatchObject({
      eventPage: { hostDescription: "I've taught sleep for ten years." },
    });
  } finally {
    await db.retreatFormatPreset.update({ where: { id: formatId }, data: { active } });
    await db.adminEventCreation.deleteMany({ where: { actorUserId: admin.id } });
    await db.retreatDate.deleteMany({ where: { retreatTitleSnapshot: title } });
    await db.retreatExperience.deleteMany({ where: { title } });
    await db.authChallenge.deleteMany({ where: { email } });
    await db.adminActionLog.deleteMany({ where: { actorUserId: admin.id } });
    await db.user.delete({ where: { id: admin.id } });
  }
});
