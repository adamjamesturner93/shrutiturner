import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

// These rules act on everyone, so they have a database of their own. See scripts/test-db.mjs.
vi.hoisted(() => {
  const url = (process.env.DATABASE_URL || "").replace(/_test$/, "_deletion_test");
  if (!/^postgres(ql)?:\/\/[^/]*@(127\.0\.0\.1|localhost):\d+\/\w+_deletion_test$/.test(url))
    throw new Error("Deletion tests need the separate local test database.");
  process.env.DATABASE_URL = process.env.DIRECT_URL = url;
  // Emails are captured, never sent.
  process.env.APP_TEST_MODE = "1";
});
const settings = vi.hoisted(() => ({
  DELETION_RULES: "on",
  PARTICIPATION_RECORDS: "on",
  DELETION_LIST_TOKEN: "test" as string | undefined,
}));
const store = vi.hoisted(() => ({ files: new Map<string, Date>(), fail: false }));
/** `now` is the made-up time, so that sent emails are dated to match. */
const mail = vi.hoisted(() => ({ fail: false, now: new Date() }));

vi.mock("@/lib/env", async (original) => {
  const actual = await original<typeof import("@/lib/env")>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, key) =>
        key in settings
          ? settings[key as keyof typeof settings]
          : target[key as keyof typeof target],
    }),
  };
});
vi.mock("@vercel/blob", () => ({
  put: async (path: string, body: string) => {
    if (store.fail) throw new Error("storage is down");
    store.files.set(path, new Date(JSON.parse(body).deletedAt));
  },
  del: async (path: string) => void store.files.delete(path),
  list: async () => ({
    blobs: [...store.files].map(([pathname, uploadedAt]) => ({ pathname, uploadedAt })),
    hasMore: false,
  }),
}));
vi.mock("@/lib/privacy/inactivity-email", async (original) => {
  const actual = await original<typeof import("@/lib/privacy/inactivity-email")>();
  return {
    ...actual,
    sendInactivityWarning: async (input: Parameters<typeof actual.sendInactivityWarning>[0]) => {
      if (mail.fail) throw new Error("no such address");
      await actual.sendInactivityWarning(input);
      const { db } = await import("@/lib/db");
      await db.emailDelivery.updateMany({
        where: { userId: input.user.id, createdAt: { lte: new Date() } },
        data: { createdAt: mail.now },
      });
    },
  };
});

import { db } from "@/lib/db";
import { checkDataCleanUp } from "@/lib/jobs/check-daily-jobs";
import { isAccountDeleted } from "@/lib/privacy/account-status";
import { addMonths } from "@/lib/privacy/activity";
import {
  finishOutsideTask,
  getDeletionReport,
  restartWarnings,
} from "@/lib/privacy/deletion-report";
import { runDeletionRules } from "@/lib/privacy/deletion-rules";
import { captureParticipation } from "@/lib/privacy/participation";
import { repeatDeletions } from "@/lib/privacy/repeat-deletions";
import { buildUserExportData, executePrivacyDeletion } from "@/lib/privacy/service";
import { withdrawHealthConsent } from "@/lib/privacy/withdraw-consent";

const PREFIX = "deletion-test-";
const DAY = 86_400_000;
const START = new Date("2031-01-15T08:00:00.000Z");
const after = (months: number, days = 0) =>
  new Date(addMonths(START, months).getTime() + days * DAY);
const before = (months: number) => addMonths(START, -months);
const newEmail = () => `${PREFIX}${randomUUID()}@example.test`;
const run = (now: Date) => {
  mail.now = now;
  return runDeletionRules({ now });
};

const addUser = (data: Partial<Prisma.UserCreateInput> = {}) =>
  db.user.create({
    data: {
      email: newEmail(),
      emailVerified: START,
      firstName: "Sam",
      lastName: "Lee",
      lastActiveAt: START,
      ...data,
    },
  });

const addHealth = (userId: string, lastUpdatedAt = START) =>
  db.healthProfile.create({
    data: {
      userId,
      declarationStatus: "context_declared",
      additionalNotes: "Private note",
      lastUpdatedAt,
      selections: { create: { conditionKey: "asthma" } },
      revisions: {
        create: {
          updatedByUserId: userId,
          createdAt: lastUpdatedAt,
          snapshotJson: { additionalNotes: "Private note" },
        },
      },
    },
  });

async function addEvent(data: Partial<Prisma.RetreatDateUncheckedCreateInput> = {}) {
  const slug = `${PREFIX}${randomUUID()}`;
  return db.retreatDate.create({
    data: {
      externalDateId: slug,
      retreatSlug: slug,
      retreatTitleSnapshot: "Test weekend",
      retreatLocationSnapshot: "Stirling",
      startsAt: new Date(START.getTime() - 2 * DAY),
      endsAt: START,
      capacity: 10,
      pricePence: 10000,
      depositAmountPence: 10000,
      status: "open",
      eventKind: "residential_retreat",
      ...data,
    },
  });
}

/** Requests happen today, rather than on the made-up dates the other tests use. */
const addPastEvent = (data: Partial<Prisma.RetreatDateUncheckedCreateInput> = {}) =>
  addEvent({
    startsAt: new Date(Date.now() - 3 * DAY),
    endsAt: new Date(Date.now() - DAY),
    ...data,
  });

type Guest = { id?: string; email: string };
const addBooking = (
  event: { id: string; endsAt: Date },
  guests: Guest[],
  data: Partial<Prisma.RetreatBookingUncheckedCreateInput> = {}
) =>
  db.retreatBooking.create({
    data: {
      retreatDateId: event.id,
      purchaserFirstName: "Sam",
      purchaserLastName: "Lee",
      purchaserEmail: guests[0].email,
      purchaserUserId: guests[0].id,
      attendeeFirstName: "Sam",
      attendeeLastName: "Lee",
      attendeeEmail: guests[0].email,
      attendeeUserId: guests[0].id,
      phone: "07000 000000",
      emergencyContactName: "Contact",
      emergencyContactPhone: "07111 111111",
      dietaryRequirements: "Vegan",
      medicalConditions: "Asthma",
      attendeeCount: guests.length,
      totalPricePence: 10000,
      depositAmountPence: 10000,
      balanceAmountPence: 0,
      bookingStatus: "paid_in_full",
      bookedAt: new Date(event.endsAt.getTime() - 30 * DAY),
      depositPaidAt: new Date(event.endsAt.getTime() - 30 * DAY),
      stripeDepositPaymentIntentId: `pi_${randomUUID()}`,
      ...data,
      attendees: {
        create: guests.map((guest, index) => ({
          userId: guest.id,
          email: guest.email,
          firstName: index ? "Alex" : "Sam",
          lastName: index ? "Guest" : "Lee",
          displayName: "Guest",
          isPrimary: index === 0,
          isPurchaser: index === 0,
          dietaryRequirements: "Nuts",
          status: guest.id ? ("claimed" as const) : ("pending_claim" as const),
        })),
      },
    },
    include: { attendees: true },
  });

const findUser = (id: string) => db.user.findUniqueOrThrow({ where: { id } });
const findRecords = (email: string) =>
  db.participationRecord.findMany({ where: { person: { email } } });
const countHealth = (userId: string) => db.healthProfile.count({ where: { userId } });
const warningsTo = (userId: string) =>
  db.emailDelivery.count({ where: { userId, templateKey: "account-inactivity" } });

/** Goes through both warnings, and returns the day the account is due to be deleted. */
async function warnTwice(from: Date) {
  const first = new Date(addMonths(from, 12).getTime() - 30 * DAY);
  await run(first);
  await run(new Date(first.getTime() + 23 * DAY));
  return new Date(first.getTime() + 30 * DAY);
}

async function cleanUp() {
  const mine = { startsWith: PREFIX };
  const ids = created;
  await db.retreatBooking.deleteMany({ where: { retreatDate: { retreatSlug: mine } } });
  await db.retreatDate.deleteMany({ where: { retreatSlug: mine } });
  await db.participationPerson.deleteMany({ where: { email: mine } });
  await db.legalHold.deleteMany({ where: { email: mine } });
  await db.coachingApplication.deleteMany({ where: { applicantEmail: mine } });
  await db.contactSubmission.deleteMany({ where: { email: mine } });
  await db.giftPurchase.deleteMany({ where: { productSlug: mine } });
  await db.newsletterSubscriber.deleteMany({ where: { token: mine } });
  await db.emailDelivery.deleteMany({
    where: { OR: [{ toEmail: mine }, { userId: { in: ids } }, { tag: mine }] },
  });
  await db.emailEvent.deleteMany({ where: { OR: [{ email: mine }, { messageId: mine }] } });
  await db.billingEvent.deleteMany({ where: { providerEventId: mine } });
  await db.outsideDeletionTask.deleteMany({ where: { email: mine } });
  await db.deletionLog.deleteMany({});
  await db.adminActionLog.deleteMany({ where: { actorUserId: { in: ids } } });
  await db.privacyRequest.deleteMany({ where: { actorUserId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
}
let created: string[] = [];
const track = async <T extends { id: string }>(user: Promise<T>) => {
  const made = await user;
  created.push(made.id);
  return made;
};

beforeEach(() => {
  settings.DELETION_RULES = "on";
  settings.PARTICIPATION_RECORDS = "on";
  settings.DELETION_LIST_TOKEN = "test";
  store.files.clear();
  store.fail = false;
  mail.fail = false;
});
afterEach(async () => {
  await cleanUp();
  created = [];
});

describe("health information", () => {
  it("keeps a current client's declaration, however old it is", async () => {
    const client = await track(addUser());
    await addHealth(client.id, before(7));
    await db.coachingClientProfile.create({
      data: { userId: client.id, tier: "unsure", status: "active", startDate: before(20) },
    });
    await run(after(30));
    expect(await countHealth(client.id)).toBe(1);
    expect((await findUser(client.id)).deletedAt).toBeNull();
    expect(await warningsTo(client.id)).toBe(0);
  });

  it("goes after 6 months without activity, and the account stays", async () => {
    const user = await track(addUser({ hasConsentedToHealthData: true }));
    await addHealth(user.id);
    await run(after(6, -1));
    expect(await countHealth(user.id)).toBe(1);
    await run(after(6));
    expect(await countHealth(user.id)).toBe(0);
    expect(await findUser(user.id)).toMatchObject({
      deletedAt: null,
      firstName: "Sam",
      hasConsentedToHealthData: false,
    });
    expect(await findRecords(user.email)).toHaveLength(0);
  });

  it("moves to the private record for someone who took part", async () => {
    const user = await track(addUser());
    await addHealth(user.id);
    await addBooking(await addEvent(), [user]);
    await run(after(6));
    expect(await countHealth(user.id)).toBe(0);
    const types = (await findRecords(user.email)).map(({ type }) => type);
    expect(types).toEqual(
      expect.arrayContaining(["activity", "booking_health", "health_declaration"])
    );
  });

  it("never touches staff", async () => {
    const admin = await track(addUser({ role: "owner_admin" }));
    await addHealth(admin.id);
    await run(after(40));
    expect(await countHealth(admin.id)).toBe(1);
    expect((await findUser(admin.id)).deletedAt).toBeNull();
  });
});

describe("inactive accounts", () => {
  it("warns twice, then deletes the account and the accepted terms", async () => {
    const user = await track(addUser({ acceptedTermsVersion: "1" }));
    await db.acceptanceEvent.create({
      data: { userId: user.id, type: "terms", version: "1", acceptanceSurface: "test" },
    });
    const day = await warnTwice(START);
    expect(await warningsTo(user.id)).toBe(2);
    await run(new Date(day.getTime() - DAY));
    expect((await findUser(user.id)).deletedAt).toBeNull();
    await run(day);
    expect(await findUser(user.id)).toMatchObject({
      email: `deleted+${user.id}@redacted.invalid`,
      firstName: null,
      acceptedTermsVersion: null,
      deletedAt: day,
    });
    expect(await db.acceptanceEvent.count({ where: { userId: user.id } })).toBe(0);
    expect([...store.files.keys()]).toEqual([`deleted-accounts/${user.id}.inactivity.json`]);
    expect(await db.deletionLog.findMany({ where: { accountId: user.id } })).toHaveLength(1);
    // The list outlasts every backup, and no longer.
    await run(new Date(day.getTime() + 89 * DAY));
    expect(store.files.size).toBe(1);
    await run(new Date(day.getTime() + 91 * DAY));
    expect(store.files.size).toBe(0);
  });

  it("starts again when someone logs in after a warning", async () => {
    const user = await track(addUser());
    await run(after(12, -30));
    await db.user.update({ where: { id: user.id }, data: { lastActiveAt: after(12, -20) } });
    await run(after(12, 1));
    expect((await findUser(user.id)).deletedAt).toBeNull();
    expect(await db.inactivityNotice.count({ where: { userId: user.id } })).toBe(0);
    await run(after(22));
    expect(await warningsTo(user.id)).toBe(1);
    await run(after(23));
    expect(await warningsTo(user.id)).toBe(2);
  });

  it("gives the full notice when warnings start late", async () => {
    const user = await track(addUser());
    await run(after(20));
    await run(after(20, 1));
    expect(await warningsTo(user.id)).toBe(1);
    await run(after(20, 23));
    await run(after(20, 29));
    expect((await findUser(user.id)).deletedAt).toBeNull();
    await run(after(20, 30));
    expect((await findUser(user.id)).deletedAt).not.toBeNull();
  });

  it("doesn't delete when a warning can't be sent, and says so", async () => {
    const user = await track(addUser());
    mail.fail = true;
    await expect(run(after(13))).rejects.toThrow("warnings");
    expect(
      await db.inactivityNotice.findUniqueOrThrow({ where: { userId: user.id } })
    ).toMatchObject({ problem: "not sent", firstSentAt: null });
    await expect(run(after(15))).rejects.toThrow("warnings");
    expect((await findUser(user.id)).deletedAt).toBeNull();
  });

  it("doesn't delete when a warning bounced", async () => {
    const user = await track(addUser());
    await run(after(12, -30));
    const delivery = await db.emailDelivery.findFirstOrThrow({ where: { userId: user.id } });
    await db.emailEvent.create({
      data: {
        providerEventId: `${PREFIX}${randomUUID()}`,
        type: "bounced",
        email: user.email,
        userId: user.id,
        deliveryId: delivery.id,
        eventAt: after(12, -30),
      },
    });
    await run(after(12, -7));
    await run(after(12, 30));
    expect((await findUser(user.id)).deletedAt).toBeNull();
    expect(
      (await db.inactivityNotice.findUniqueOrThrow({ where: { userId: user.id } })).problem
    ).toBe("bounced");
  });

  it("keeps the private and payment records, and the newsletter", async () => {
    const user = await track(addUser());
    const booking = await addBooking(await addEvent(), [user]);
    await db.newsletterSubscriber.create({
      data: {
        email: user.email,
        userId: user.id,
        status: "subscribed",
        token: `${PREFIX}${randomUUID()}`,
      },
    });
    await run(await warnTwice(START));
    expect((await findUser(user.id)).deletedAt).not.toBeNull();
    expect((await findRecords(user.email)).some(({ type }) => type === "activity")).toBe(true);
    expect(await db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      purchaserFirstName: "Deleted",
      totalPricePence: 10000,
      stripeDepositPaymentIntentId: booking.stripeDepositPaymentIntentId,
    });
    expect(
      await db.newsletterSubscriber.findUniqueOrThrow({ where: { email: user.email } })
    ).toMatchObject({ status: "subscribed", userId: null });
  });

  it("waits for an unused gift and for an upcoming booking made with their email", async () => {
    const giver = await track(addUser());
    const guest = await track(addUser());
    await db.giftPurchase.create({
      data: {
        code: `${PREFIX}${randomUUID()}`,
        type: "retreat",
        status: "purchased",
        purchaserFirstName: "Someone",
        purchaserLastName: "Else",
        purchaserEmail: newEmail(),
        recipientFirstName: "Sam",
        recipientLastName: "Lee",
        recipientEmail: giver.email.toUpperCase(),
        deliveryTarget: "recipient",
        productSlug: `${PREFIX}gift`,
        productTitleSnapshot: "Gift",
        totalPaidPence: 1000,
      },
    });
    await addBooking(await addEvent({ startsAt: after(30), endsAt: after(30, 2) }), [
      { email: guest.email },
    ]);
    await run(after(20));
    expect(await warningsTo(giver.id)).toBe(0);
    expect(await warningsTo(guest.id)).toBe(0);
  });
});

describe("private records", () => {
  it("go 3 years after the last activity ended, and don't come back", async () => {
    const user = await track(addUser({ lastActiveAt: after(60) }));
    await addBooking(await addEvent(), [user]);
    await captureParticipation({ now: after(0, 8) });
    await run(after(36, -1));
    expect((await findRecords(user.email)).length).toBeGreaterThan(0);
    await run(after(36));
    expect(await findRecords(user.email)).toHaveLength(0);
    await run(after(36, 1));
    expect(await findRecords(user.email)).toHaveLength(0);
  });

  it("each have their own 3 years, whatever someone does later", async () => {
    const user = await track(addUser({ lastActiveAt: after(70) }));
    await addHealth(user.id, before(1));
    await addBooking(await addEvent(), [user]);
    await addBooking(await addEvent({ startsAt: after(24, -2), endsAt: after(24) }), [user]);
    await captureParticipation({ now: after(24, 8) });
    const all = await findRecords(user.email);
    expect(all.filter(({ type }) => type === "activity")).toHaveLength(2);
    expect(all.filter(({ type }) => type === "health_declaration")).toHaveLength(2);

    await run(after(36));
    const left = await findRecords(user.email);
    expect(left.filter(({ type }) => type === "activity")).toMatchObject([{ endsAt: after(24) }]);
    expect(left.filter(({ type }) => type === "health_declaration")).toHaveLength(1);

    await run(after(60));
    expect(await findRecords(user.email)).toHaveLength(0);
    expect(await db.participationPerson.count({ where: { email: user.email } })).toBe(0);
  });
});

describe("deleting on request", () => {
  it("removes the profile at once, and keeps the private and payment records", async () => {
    const user = await track(addUser({ pendingEmail: newEmail(), stripeCustomerId: randomUUID() }));
    const friend = newEmail();
    const booking = await addBooking(await addPastEvent(), [user, { email: friend }]);
    await addHealth(user.id, new Date("2026-01-01"));
    await db.account.create({
      data: { userId: user.id, type: "oidc", provider: "google", providerAccountId: randomUUID() },
    });
    await db.newsletterSubscriber.create({
      data: {
        email: user.email,
        userId: user.id,
        firstName: "Sam",
        status: "subscribed",
        token: `${PREFIX}${randomUUID()}`,
      },
    });
    const notice = await db.emailDelivery.create({
      data: {
        toEmail: "shruti@example.test",
        templateKey: "notice",
        subject: "Sam Lee wrote to you",
        tag: `${PREFIX}notice`,
        status: "failed",
        payloadJson: { textBody: `From ${user.email}: I have asthma` },
      },
    });
    expect(await isAccountDeleted(user.id)).toBe(false);

    await executePrivacyDeletion(user.id, user.id);

    expect(await findUser(user.id)).toMatchObject({ name: "Deleted User", pendingEmail: null });
    expect(await isAccountDeleted(user.id)).toBe(true);
    expect(await countHealth(user.id)).toBe(0);
    expect(await db.account.count({ where: { userId: user.id } })).toBe(0);
    const types = (await findRecords(user.email)).map(({ type }) => type);
    expect(types).toEqual(expect.arrayContaining(["activity", "health_declaration"]));
    const left = await db.retreatBooking.findUniqueOrThrow({
      where: { id: booking.id },
      include: { attendees: { orderBy: { isPrimary: "desc" } } },
    });
    expect(left.stripeDepositPaymentIntentId).toBe(booking.stripeDepositPaymentIntentId);
    expect(left.medicalConditions).toBeNull();
    // The other guest is untouched.
    expect(left.attendees.map(({ firstName }) => firstName)).toEqual(["Deleted", "Alex"]);
    expect(left.attendees[1]).toMatchObject({ email: friend, dietaryRequirements: "Nuts" });
    expect(await db.newsletterSubscriber.findFirst({ where: { email: user.email } })).toBeNull();
    expect(await db.emailDelivery.findUniqueOrThrow({ where: { id: notice.id } })).toMatchObject({
      toEmail: "shruti@example.test",
      subject: "[deleted]",
      payloadJson: {},
      retryable: false,
      resolutionCode: "content_deleted",
    });
  });

  it("leaves the buyer's details when only their guest's account is deleted", async () => {
    const buyer = await track(addUser());
    const guest = await track(addUser({ firstName: "Alex" }));
    const booking = await addBooking(await addPastEvent(), [buyer, guest]);
    await executePrivacyDeletion(guest.id, guest.id);
    const left = await db.retreatBooking.findUniqueOrThrow({
      where: { id: booking.id },
      include: { attendees: { orderBy: { isPrimary: "desc" } } },
    });
    expect(left).toMatchObject({ purchaserEmail: buyer.email, attendeeEmail: buyer.email });
    expect(left.phone).toBe("07000 000000");
    expect(left.attendees.map(({ firstName }) => firstName)).toEqual(["Sam", "Deleted"]);
  });

  it("keeps no private record after a talk without exercise", async () => {
    const user = await track(addUser());
    const talk = await addPastEvent({
      eventKind: "online_workshop",
      educationalFeatures: true,
      requiresOfferingClearance: false,
    });
    await addBooking(talk, [user]);
    await executePrivacyDeletion(user.id, user.id);
    expect(await findRecords(user.email)).toHaveLength(0);
  });

  it("asks people to finish what's current, and lets Shruti go ahead", async () => {
    const admin = await track(addUser({ role: "owner_admin" }));
    const user = await track(addUser());
    const profile = await db.coachingClientProfile.create({
      data: {
        userId: user.id,
        tier: "unsure",
        status: "active",
        startDate: new Date(Date.now() - 30 * DAY),
        everfitConnectionStatus: "connected",
      },
    });
    await db.coachingSubscriptionProjection.create({
      data: {
        coachingClientProfileId: profile.id,
        stripeSubscriptionId: `sub_${randomUUID()}`,
        status: "active",
        unitAmountPence: 100,
        interval: "month",
        lastStripeEventAt: new Date(),
      },
    });
    await expect(executePrivacyDeletion(user.id, user.id)).rejects.toMatchObject({
      message: "PRIVACY_DELETION_CURRENT",
      cause: ["Coaching", "A coaching subscription"],
    });
    expect((await findUser(user.id)).deletedAt).toBeNull();

    await executePrivacyDeletion(admin.id, user.id);
    expect((await findUser(user.id)).deletedAt).not.toBeNull();
    const tasks = await db.outsideDeletionTask.findMany({ where: { email: user.email } });
    expect(tasks.map(({ service }) => service).sort()).toEqual(["Everfit", "Stripe"]);
    const [coaching] = (await findRecords(user.email)).filter(({ type }) => type === "activity");
    expect(coaching.endsAt).not.toBeNull();
  });

  it("changes nothing if the deletion list can't be written", async () => {
    const user = await track(addUser());
    store.fail = true;
    await expect(executePrivacyDeletion(user.id, user.id)).rejects.toThrow("storage is down");
    expect(await findUser(user.id)).toMatchObject({ email: user.email, deletedAt: null });
  });

  it("keeps health and accepted terms for now while the rules are off", async () => {
    settings.DELETION_RULES = "off";
    settings.DELETION_LIST_TOKEN = undefined;
    const user = await track(addUser());
    await addHealth(user.id);
    await executePrivacyDeletion(user.id, user.id);
    expect((await findUser(user.id)).firstName).toBeNull();
    expect(await countHealth(user.id)).toBe(1);

    settings.DELETION_RULES = "on";
    settings.DELETION_LIST_TOKEN = "test";
    await runDeletionRules({ now: addMonths(new Date(), 7) });
    expect(await countHealth(user.id)).toBe(0);
  });
});

describe("everything else", () => {
  it("clears event details after 6 months, and keeps the booking", async () => {
    const email = newEmail();
    const booking = await addBooking(await addEvent(), [{ email }]);
    await run(after(6));
    expect(
      await db.retreatBooking.findUniqueOrThrow({
        where: { id: booking.id },
        include: { attendees: true },
      })
    ).toMatchObject({
      purchaserEmail: email,
      phone: "",
      dietaryRequirements: null,
      medicalConditions: null,
      attendees: [{ dietaryRequirements: null }],
    });
    // The health answer was copied before it was cleared.
    expect((await findRecords(email)).some(({ type }) => type === "booking_health")).toBe(true);
  });

  it("removes names and Stripe references from payments after 3 years", async () => {
    const email = newEmail();
    const booking = await addBooking(await addEvent(), [{ email }]);
    await db.billingEvent.create({
      data: {
        providerEventId: `${PREFIX}${randomUUID()}`,
        type: "checkout.session.completed",
        createdAt: START,
        payloadJson: { data: { object: { customer_details: { email } } } },
      },
    });
    const findPayment = () => db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } });
    await run(after(36, -1));
    expect((await findPayment()).purchaserEmail).toBe(email);
    await run(after(36));
    expect(await findPayment()).toMatchObject({
      purchaserFirstName: "Deleted",
      stripeDepositPaymentIntentId: null,
      totalPricePence: 10000,
    });
    expect(
      await db.billingEvent.count({ where: { providerEventId: { startsWith: PREFIX } } })
    ).toBe(0);
  });

  it("clears declined enquiries after 6 months and messages 12 months after the last", async () => {
    const email = newEmail();
    const enquiry = await db.coachingApplication.create({
      data: {
        applicantFirstName: "Sam",
        applicantLastName: "Lee",
        applicantEmail: email,
        tier: "unsure",
        status: "declined",
        answersJson: { goal: "Private" },
        adminNotes: "Private",
        updatedAt: START,
      },
    });
    for (const createdAt of [START, after(6)])
      await db.contactSubmission.create({
        data: {
          firstName: "Sam",
          lastName: "Lee",
          email,
          topic: "general",
          message: "Hi",
          createdAt,
        },
      });
    const countMessages = () => db.contactSubmission.count({ where: { email } });
    await run(after(6));
    expect(
      await db.coachingApplication.findUniqueOrThrow({ where: { id: enquiry.id } })
    ).toMatchObject({ answersJson: {}, adminNotes: null, applicantEmail: email });
    await run(after(13));
    expect(await countMessages()).toBe(2);
    await run(after(18));
    expect(await countMessages()).toBe(0);
  });

  it("clears email records after 12 months, and stored downloads after 30 days", async () => {
    const user = await track(addUser({ lastActiveAt: after(100) }));
    const addDelivery = (campaignId?: string) =>
      db.emailDelivery.create({
        data: {
          toEmail: user.email,
          campaignId,
          templateKey: "x",
          subject: "Hi",
          tag: `${PREFIX}x`,
          status: "sent",
          payloadJson: { textBody: "Private" },
          createdAt: START,
        },
      });
    const campaign = await db.emailCampaign.create({
      data: { providerCampaignId: `${PREFIX}${randomUUID()}`, subject: "News", status: "sent" },
    });
    const single = await addDelivery();
    const newsletter = await addDelivery(campaign.id);
    const download = await db.privacyRequest.create({
      data: {
        userId: user.id,
        actorUserId: user.id,
        type: "export",
        status: "completed",
        summaryJson: { a: 1 },
        createdAt: START,
      },
    });
    await run(after(0, 30));
    expect(
      (await db.privacyRequest.findUniqueOrThrow({ where: { id: download.id } })).summaryJson
    ).toBeNull();
    expect(await db.emailDelivery.count({ where: { toEmail: user.email } })).toBe(2);
    await run(after(12));
    expect(await db.emailDelivery.findUnique({ where: { id: single.id } })).toBeNull();
    expect(await db.emailDelivery.findUnique({ where: { id: newsletter.id } })).toMatchObject({
      toEmail: "deleted@redacted.invalid",
      payloadJson: {},
      status: "sent",
    });
    await db.emailCampaign.delete({ where: { id: campaign.id } });
  });
});

describe("running it", () => {
  it("only counts while it's off", async () => {
    settings.DELETION_RULES = "off";
    settings.PARTICIPATION_RECORDS = "off";
    const user = await track(addUser());
    await addHealth(user.id);
    const result = await run(after(13));
    expect(result.reportOnly).toBe(true);
    expect(result.due).toMatchObject({ health: expect.any(Number), accounts: expect.any(Number) });
    expect(result.due.health).toBeGreaterThan(0);
    expect(await countHealth(user.id)).toBe(1);
    expect(await warningsTo(user.id)).toBe(0);
    expect(await findUser(user.id)).toMatchObject({ deletedAt: null, email: user.email });
    expect(store.files.size).toBe(0);
  });

  it("refuses to delete without the private records or the deletion list", async () => {
    settings.PARTICIPATION_RECORDS = "off";
    await expect(run(START)).rejects.toThrow("PARTICIPATION_RECORDS");
    settings.PARTICIPATION_RECORDS = "on";
    settings.DELETION_LIST_TOKEN = undefined;
    await expect(run(START)).rejects.toThrow("DELETION_LIST_TOKEN");
  });

  it("deletes nothing for someone on a legal hold, until it's lifted", async () => {
    const user = await track(addUser());
    await addHealth(user.id);
    const booking = await addBooking(await addEvent(), [user]);
    const enquiry = await db.coachingApplication.create({
      data: {
        applicantFirstName: "Sam",
        applicantLastName: "Lee",
        applicantEmail: user.email,
        tier: "unsure",
        status: "declined",
        answersJson: { goal: "Kept" },
        updatedAt: START,
      },
    });
    await captureParticipation({ now: after(0, 8) });
    const hold = await db.legalHold.create({
      data: { email: user.email, reason: "Claim", reviewOn: after(100), createdByUserId: user.id },
    });
    await run(after(50));
    expect(await countHealth(user.id)).toBe(1);
    expect(await findRecords(user.email)).not.toHaveLength(0);
    expect(await warningsTo(user.id)).toBe(0);
    const findBooking = () => db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } });
    const findEnquiry = () =>
      db.coachingApplication.findUniqueOrThrow({ where: { id: enquiry.id } });
    expect((await findBooking()).medicalConditions).toBe("Asthma");
    expect((await findEnquiry()).answersJson).toEqual({ goal: "Kept" });
    await db.legalHold.update({ where: { id: hold.id }, data: { liftedAt: after(50) } });
    await run(after(50, 1));
    expect(await countHealth(user.id)).toBe(0);
    expect((await findBooking()).medicalConditions).toBeNull();
    expect((await findEnquiry()).answersJson).toEqual({});
  });

  it("stops at a hold added between the warning and the deletion", async () => {
    const user = await track(addUser());
    const day = await warnTwice(START);
    await db.legalHold.create({
      data: { email: user.email, reason: "Claim", reviewOn: after(100), createdByUserId: user.id },
    });
    await run(day);
    expect((await findUser(user.id)).deletedAt).toBeNull();
  });

  it("changes nothing the second time, and finishes the next day if it runs out of time", async () => {
    const people = [await track(addUser()), await track(addUser())];
    for (const { id } of people) await addHealth(id);
    const stopped = await runDeletionRules({ now: after(7), timeLimitMs: -1 });
    expect(stopped.finished).toBe(false);
    expect(await countHealth(people[0].id)).toBe(1);
    expect((await run(after(7))).done.health).toBeGreaterThanOrEqual(2);
    const again = await run(after(7));
    expect(Object.values(again.done).every((count) => count === 0)).toBe(true);
  });

  it("deletes accounts again after a backup brings them back", async () => {
    const user = await track(addUser());
    await executePrivacyDeletion(user.id, user.id);
    await db.user.update({
      where: { id: user.id },
      data: { email: user.email, firstName: "Sam", deletedAt: null },
    });
    expect(await repeatDeletions()).toMatchObject({ found: 1, deleted: 0 });
    expect(await repeatDeletions({ confirm: true })).toMatchObject({ found: 1, deleted: 1 });
    expect(await findUser(user.id)).toMatchObject({ firstName: null });
    expect(await repeatDeletions()).toMatchObject({ listed: 1, found: 0 });
  });
});

describe("withdrawing consent", () => {
  it("deletes health information, keeps the private record and tells Shruti", async () => {
    const user = await track(addUser({ hasConsentedToHealthData: true }));
    await addHealth(user.id, new Date("2026-01-01"));
    const booking = await addBooking(await addPastEvent(), [user]);
    await withdrawHealthConsent(user.id);
    expect(await countHealth(user.id)).toBe(0);
    expect(await findUser(user.id)).toMatchObject({
      deletedAt: null,
      hasConsentedToHealthData: false,
    });
    expect(
      (await db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } })).medicalConditions
    ).toBeNull();
    const types = (await findRecords(user.email)).map(({ type }) => type);
    expect(types).toEqual(expect.arrayContaining(["health_declaration", "booking_health"]));
    expect(
      await db.emailDelivery.count({
        where: { userId: user.id, tag: "health-consent-withdrawn", status: "sent" },
      })
    ).toBe(1);
  });

  it("isn't offered until the rules are on", async () => {
    settings.DELETION_RULES = "off";
    const user = await track(addUser());
    await addHealth(user.id);
    await expect(withdrawHealthConsent(user.id)).rejects.toThrow("Please email");
    expect(await countHealth(user.id)).toBe(1);
  });
});

describe("what Shruti sees", () => {
  it("lists inactive accounts, tasks and warnings that failed", async () => {
    const admin = await track(addUser({ role: "owner_admin" }));
    const user = await track(addUser());
    mail.fail = true;
    await expect(run(after(13))).rejects.toThrow("warnings");
    const task = await db.outsideDeletionTask.create({
      data: { service: "Everfit", instruction: "Delete", name: "Sam", email: newEmail() },
    });

    const report = await getDeletionReport(after(13));
    expect(report.inactive).toContainEqual(
      expect.objectContaining({ id: user.id, accountDueOn: after(12) })
    );
    expect(report.problems).toMatchObject([{ userId: user.id, bounced: false }]);
    expect(report.tasks).toMatchObject([{ id: task.id, service: "Everfit" }]);

    await restartWarnings(admin.id, user.id);
    await finishOutsideTask(admin.id, task.id);
    expect(await getDeletionReport(after(13))).toMatchObject({ problems: [], tasks: [] });
    expect(
      await db.outsideDeletionTask.findUniqueOrThrow({ where: { id: task.id } })
    ).toMatchObject({ name: null, email: null });
    await db.outsideDeletionTask.delete({ where: { id: task.id } });
  });

  it("sends an alert when the clean-up fails or stops running", async () => {
    const addRun = (status: "succeeded" | "failed", startedAt: Date) =>
      db.scheduledJobRun.create({
        data: { jobName: "deletion_rules", triggerType: "cron", status, startedAt },
      });
    const alerts = () => db.emailDelivery.count({ where: { tag: "data-clean-up-alert" } });
    const other = await db.scheduledJobRun.create({
      data: {
        jobName: "event_emails",
        triggerType: "cron",
        status: "succeeded",
        startedAt: after(0),
      },
    });
    // On the day it's released, before its first run.
    expect(await checkDataCleanUp(after(0))).toEqual({ problem: null });
    expect(await checkDataCleanUp(after(0, 3))).toEqual({ problem: "late" });
    await db.scheduledJobRun.delete({ where: { id: other.id } });
    await db.emailDelivery.deleteMany({ where: { tag: "data-clean-up-alert" } });
    await addRun("succeeded", after(0));
    expect(await checkDataCleanUp(after(0, 1))).toEqual({ problem: null });
    expect(await alerts()).toBe(0);
    await addRun("failed", after(0, 1));
    expect(await checkDataCleanUp(after(0, 1))).toEqual({ problem: "failed" });
    expect(await checkDataCleanUp(after(0, 3))).toEqual({ problem: "late" });
    expect(await alerts()).toBe(2);
    await db.scheduledJobRun.deleteMany({});
    await db.emailDelivery.deleteMany({ where: { tag: "data-clean-up-alert" } });
  });

  it("includes the private record in someone's download, and nobody else's", async () => {
    const user = await track(addUser());
    await addBooking(await addPastEvent(), [user, { email: newEmail() }]);
    await captureParticipation({ now: new Date(Date.now() + 8 * DAY) });
    const { participation } = await buildUserExportData(user.id);
    expect(participation.map(({ email }) => email)).toEqual([user.email]);
    expect(participation[0].records.length).toBeGreaterThan(0);
  });
});
