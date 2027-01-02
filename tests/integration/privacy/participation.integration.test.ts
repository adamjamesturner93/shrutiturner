import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { recordLastActive } from "@/lib/privacy/last-active";
import { captureParticipation } from "@/lib/privacy/participation";

if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL || "").hostname))
  throw new Error("Participation tests require local Postgres.");

const PREFIX = "participation-test-";
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
const newEmail = () => `${PREFIX}${randomUUID()}@example.test`;

const addUser = (data: Partial<Prisma.UserCreateInput> = {}) =>
  db.user.create({
    data: {
      email: newEmail(),
      emailVerified: new Date(),
      firstName: "Sam",
      lastName: "Lee",
      dob: new Date("1985-05-05"),
      ...data,
    },
  });

const addEvent = (data: Partial<Prisma.RetreatDateUncheckedCreateInput> = {}) => {
  const slug = `${PREFIX}${randomUUID()}`;
  return db.retreatDate.create({
    data: {
      externalDateId: slug,
      retreatSlug: slug,
      retreatTitleSnapshot: "Test weekend",
      retreatLocationSnapshot: "Stirling",
      startsAt: daysAgo(13),
      endsAt: daysAgo(11),
      capacity: 10,
      pricePence: 10000,
      depositAmountPence: 10000,
      status: "open",
      eventKind: "residential_retreat",
      ...data,
    },
  });
};

type Guest = { userId?: string; email: string; firstName?: string; lastName?: string };

const addBooking = (
  retreatDateId: string,
  guests: Guest[],
  data: Partial<Prisma.RetreatBookingUncheckedCreateInput> = {}
) => {
  const [first] = guests;
  return db.retreatBooking.create({
    data: {
      retreatDateId,
      purchaserFirstName: first.firstName || "Sam",
      purchaserLastName: first.lastName || "Lee",
      purchaserEmail: first.email,
      purchaserUserId: first.userId,
      attendeeFirstName: first.firstName || "Sam",
      attendeeLastName: first.lastName || "Lee",
      attendeeEmail: first.email,
      attendeeUserId: first.userId,
      phone: "07000 000000",
      emergencyContactName: "Secret Contact",
      emergencyContactPhone: "07111 111111",
      dietaryRequirements: "Secret diet",
      attendeeCount: guests.length,
      totalPricePence: 10000,
      depositAmountPence: 10000,
      balanceAmountPence: 0,
      bookingStatus: "paid_in_full",
      ...data,
      attendees: {
        create: guests.map((guest, index) => ({
          userId: guest.userId,
          email: guest.email,
          firstName: guest.firstName || "Sam",
          lastName: guest.lastName || "Lee",
          displayName: "Guest",
          isPrimary: index === 0,
          isPurchaser: index === 0,
          status: guest.userId ? ("claimed" as const) : ("pending_claim" as const),
        })),
      },
    },
    include: { attendees: true },
  });
};

const people = (email: string) =>
  db.participationPerson.findMany({
    where: { email },
    include: { records: { orderBy: { occurredAt: "asc" } } },
    orderBy: { createdAt: "asc" },
  });
const ofType = (person: Awaited<ReturnType<typeof people>>[number], type: string) =>
  person.records.filter((record) => record.type === type);

afterEach(async () => {
  vi.restoreAllMocks();
  const mine = { startsWith: PREFIX };
  await db.participationPerson.deleteMany({ where: { email: mine } });
  await db.retreatBooking.deleteMany({ where: { retreatDate: { retreatSlug: mine } } });
  await db.retreatDate.deleteMany({ where: { retreatSlug: mine } });
  await db.user.deleteMany({
    where: { OR: [{ email: mine }, { adminNotes: PREFIX }] },
  });
});

describe("participation records", () => {
  it("copies only what applied to the activity, and who cleared them", async () => {
    const user = await addUser();
    const event = await addEvent();
    await addBooking(event.id, [{ userId: user.id, email: user.email }], {
      medicalConditions: "Asthma",
      mobilityNeeds: "Ground floor",
    });
    const profile = await db.healthProfile.create({ data: { userId: user.id } });
    for (const [note, days] of [
      ["old", 60],
      ["reviewed", 30],
      ["at the start", 20],
      ["during", 12],
      ["afterwards", 5],
    ] as const)
      await db.healthProfileRevision.create({
        data: {
          profileId: profile.id,
          updatedByUserId: user.id,
          createdAt: daysAgo(days),
          snapshotJson: { additionalNotes: note, updateContext: { sourceNote: "Secret source" } },
        },
      });
    const reviewer = await addUser({ firstName: "Robin", lastName: "Reviewer" });
    await db.offeringClearance.create({
      data: {
        userId: user.id,
        offeringKey: `event:${event.id}`,
        status: "cleared_with_considerations",
        considerations: "Use a chair",
        reviewedAt: daysAgo(25),
        reviewerId: reviewer.id,
      },
    });
    for (const [type, version, days] of [
      ["terms", "1", 50],
      ["terms", "2", 20],
      ["terms", "3", 2],
      ["health_waiver", "2", 20],
      ["coaching_agreement", "2", 20],
      ["marketing", "2", 20],
    ] as const)
      await db.acceptanceEvent.create({
        data: {
          userId: user.id,
          type,
          version,
          acceptanceSurface: "checkout",
          acceptedAt: daysAgo(days),
        },
      });

    await captureParticipation();

    const [person, ...others] = await people(user.email);
    expect(others).toEqual([]);
    expect(person).toMatchObject({ userId: user.id, firstName: "Sam", phone: "07000 000000" });
    expect(person.dob).toEqual(user.dob);
    const [activity] = ofType(person, "activity");
    expect(activity).toMatchObject({
      occurredAt: event.startsAt,
      endsAt: event.endsAt,
      dataJson: { title: "Test weekend" },
    });
    expect(
      ofType(person, "health_declaration").map(
        ({ dataJson }) =>
          (dataJson as { declaration: { additionalNotes: string } }).declaration.additionalNotes
      )
    ).toEqual(["reviewed", "at the start", "during"]);
    expect(ofType(person, "booking_health")[0].dataJson).toMatchObject({
      medicalConditions: "Asthma",
      mobilityNeeds: "Ground floor",
    });
    expect(ofType(person, "exercise_clearance")[0].dataJson).toMatchObject({
      considerations: "Use a chair",
      reviewedBy: "Robin Reviewer",
    });
    expect(
      ofType(person, "acceptance").map(({ dataJson }) => {
        const { agreement, version } = dataJson as Record<string, string>;
        return `${agreement} ${version}`;
      })
    ).toEqual(expect.arrayContaining(["terms 2", "health_waiver 2"]));
    expect(ofType(person, "acceptance")).toHaveLength(2);
    expect(JSON.stringify(person)).not.toMatch(/Secret|marketing/);
    expect(
      person.records.every(({ id, activityId }) => id === activity.id || activityId === activity.id)
    ).toBe(true);
  });

  it("waits a week, then leaves out anyone who didn't come", async () => {
    const [came, missed] = [newEmail(), newEmail()];
    const event = await addEvent({ startsAt: daysAgo(4), endsAt: daysAgo(3) });
    await addBooking(event.id, [{ email: came }]);
    const { attendees } = await addBooking(event.id, [{ email: missed }]);
    await captureParticipation();
    expect(await people(came)).toEqual([]);
    await db.retreatAttendee.update({
      where: { id: attendees[0].id },
      data: { didNotAttendAt: new Date() },
    });
    await captureParticipation({ now: daysAgo(-5) });
    expect(await people(came)).toHaveLength(1);
    expect(await people(missed)).toEqual([]);
  });

  it("copies at once when the information is about to be deleted", async () => {
    const user = await addUser();
    const event = await addEvent({ startsAt: daysAgo(4), endsAt: daysAgo(3) });
    const { attendees } = await addBooking(event.id, [{ userId: user.id, email: user.email }]);
    await captureParticipation({ only: { userId: user.id, email: user.email } });
    expect(ofType((await people(user.email))[0], "activity")).toHaveLength(1);
    await db.retreatAttendee.update({
      where: { id: attendees[0].id },
      data: { didNotAttendAt: new Date() },
    });
    await captureParticipation({ now: daysAgo(-5) });
    expect((await people(user.email)).flatMap(({ records }) => records)).toEqual([]);
  });

  it("uses the live room to tell who took part online", async () => {
    const [joined, missed] = [await addUser(), await addUser()];
    const event = await addEvent({
      eventKind: "online_workshop",
      startsAt: daysAgo(1),
      endsAt: daysAgo(1),
    });
    const booking = await addBooking(event.id, [{ userId: joined.id, email: joined.email }]);
    await addBooking(event.id, [{ userId: missed.id, email: missed.email }]);
    await db.retreatLiveAttendance.create({
      data: {
        retreatDateId: event.id,
        userId: joined.id,
        bookingId: booking.id,
        dailySessionId: randomUUID(),
        joinedAt: daysAgo(1),
        lastEventAt: daysAgo(1),
      },
    });
    await captureParticipation();
    expect(await people(joined.email)).toHaveLength(1);
    expect(await people(missed.email)).toEqual([]);
  });

  it("changes nothing on a second run, and keeps the copy when the original changes", async () => {
    const user = await addUser();
    const event = await addEvent();
    const booking = await addBooking(event.id, [{ userId: user.id, email: user.email }], {
      medicalConditions: "Asthma",
    });
    await captureParticipation();
    const [before] = await people(user.email);

    expect(await captureParticipation()).toMatchObject({ recordsAdded: 0, peopleAdded: 0 });
    await db.retreatDate.update({
      where: { id: event.id },
      data: { retreatTitleSnapshot: "Renamed" },
    });
    await db.retreatBooking.update({
      where: { id: booking.id },
      data: { medicalConditions: "None" },
    });
    await captureParticipation();

    const [after] = await people(user.email);
    expect(ofType(after, "activity")[0].dataJson).toEqual(ofType(before, "activity")[0].dataJson);
    expect(
      ofType(after, "booking_health").map(
        ({ dataJson }) => (dataJson as { medicalConditions: string }).medicalConditions
      )
    ).toEqual(expect.arrayContaining(["Asthma", "None"]));
  });

  it("keeps the records when the account is deleted", async () => {
    const user = await addUser();
    const event = await addEvent();
    await addBooking(event.id, [{ userId: user.id, email: user.email }]);
    await captureParticipation();
    await db.retreatBooking.deleteMany({ where: { retreatDateId: event.id } });
    await db.user.delete({ where: { id: user.id } });
    await captureParticipation();
    expect(ofType((await people(user.email))[0], "activity")).toHaveLength(1);
  });

  it("doesn't bring back details from an account that was anonymised earlier", async () => {
    const user = await addUser({ adminNotes: PREFIX });
    const email = `deleted+${user.id}@redacted.invalid`;
    await db.user.update({ where: { id: user.id }, data: { email, deletedAt: new Date() } });
    const event = await addEvent();
    await addBooking(event.id, [{ userId: user.id, email }]);
    await captureParticipation();
    expect(await people(email)).toEqual([]);
  });

  it.each([
    ["an event that hasn't started", { startsAt: daysAgo(-2), endsAt: daysAgo(-1) }, {}],
    [
      "a talk without exercise",
      { educationalFeatures: true, requiresOfferingClearance: false },
      {},
    ],
    ["an unpaid booking", {}, { bookingStatus: "pending" as const }],
    [
      "a booking cancelled before the start",
      {},
      { bookingStatus: "cancelled" as const, cancelledAt: daysAgo(15) },
    ],
  ])("leaves out %s", async (_label, event, booking) => {
    const email = newEmail();
    await addBooking((await addEvent(event)).id, [{ email }], booking);
    await captureParticipation();
    expect(await people(email)).toEqual([]);
  });

  it.each([
    ["an educational workshop with exercise", { educationalFeatures: true }, {}],
    [
      "a booking cancelled after the start",
      {},
      { bookingStatus: "refunded" as const, cancelledAt: daysAgo(12) },
    ],
  ])("includes %s", async (_label, event, booking) => {
    const email = newEmail();
    await addBooking((await addEvent(event)).id, [{ email }], booking);
    await captureParticipation();
    expect(ofType((await people(email))[0], "activity")).toHaveLength(1);
  });

  it("keeps each guest's answers and agreements with the right person", async () => {
    const [first, second] = [newEmail(), newEmail()];
    const event = await addEvent();
    const booking = await addBooking(
      event.id,
      [{ email: first }, { email: second, firstName: "Alex", lastName: "Roe" }],
      { medicalConditions: "Asthma", attendeeCount: 3 }
    );
    await db.guestAcceptanceEvent.create({
      data: {
        purchaserEmail: first.toUpperCase(),
        type: "health_waiver",
        version: "2",
        acceptanceSurface: "checkout",
        retreatBookingId: booking.id,
      },
    });
    const result = await captureParticipation();
    expect(result.guestsWithoutDetails).toBeGreaterThanOrEqual(1);
    const [[sam], [alex]] = await Promise.all([people(first), people(second)]);
    expect(ofType(sam, "booking_health")).toHaveLength(1);
    expect(ofType(alex, "booking_health")).toHaveLength(0);
    expect(alex.phone).toBeNull();
    expect(ofType(sam, "acceptance")[0].dataJson).toMatchObject({ acceptedBy: "this person" });
    expect(ofType(alex, "acceptance")[0].dataJson).toMatchObject({
      acceptedBy: "the person who paid",
    });
    expect(JSON.stringify(alex)).not.toContain(first);
  });

  it("joins a guest to their account once the same email and name are confirmed", async () => {
    const email = newEmail();
    await addBooking((await addEvent()).id, [{ email }]);
    await captureParticipation();
    const user = await addUser({ email });
    await addBooking((await addEvent()).id, [{ userId: user.id, email }]);
    await captureParticipation();
    const found = await people(email);
    expect(found).toHaveLength(1);
    expect(found[0].userId).toBe(user.id);
    expect(ofType(found[0], "activity")).toHaveLength(2);
  });

  it("doesn't join an account whose email isn't confirmed", async () => {
    const email = newEmail();
    await addUser({ email, emailVerified: null });
    await addBooking((await addEvent()).id, [{ email }]);
    await captureParticipation();
    expect((await people(email))[0].userId).toBeNull();
  });

  it("keeps two people with one email apart and asks for a review", async () => {
    const user = await addUser();
    await addBooking((await addEvent()).id, [
      { userId: user.id, email: user.email },
      { email: user.email, firstName: "Alex", lastName: "Roe" },
    ]);
    await captureParticipation();
    await captureParticipation();
    const found = await people(user.email);
    expect(found.map(({ firstName, needsReview }) => [firstName, needsReview])).toEqual(
      expect.arrayContaining([
        ["Sam", expect.any(Boolean)],
        ["Alex", true],
      ])
    );
    expect(found).toHaveLength(2);
  });

  it("has no end date while coaching continues, and records each change", async () => {
    const user = await addUser();
    const client = await db.coachingClientProfile.create({
      data: { userId: user.id, tier: "coaching", status: "active", startDate: daysAgo(100) },
    });
    await captureParticipation();
    expect(ofType((await people(user.email))[0], "activity")[0].endsAt).toBeNull();

    const completedAt = daysAgo(1);
    await db.coachingClientProfile.update({
      where: { id: client.id },
      data: { status: "completed", completedAt },
    });
    await captureParticipation();
    const [person] = await people(user.email);
    expect(ofType(person, "activity")[0].endsAt).toEqual(completedAt);
    expect(ofType(person, "coaching_change")).toHaveLength(2);
  });

  it("only counts in report mode", async () => {
    const email = newEmail();
    await addBooking((await addEvent()).id, [{ email }]);
    const report = await captureParticipation({ reportOnly: true });
    expect(report).toMatchObject({ reportOnly: true });
    expect(report.recordsAdded).toBeGreaterThanOrEqual(1);
    expect(await people(email)).toEqual([]);
    expect(await captureParticipation()).toMatchObject({
      peopleAdded: report.peopleAdded,
      recordsAdded: report.recordsAdded,
    });
  });
});

describe("last active date", () => {
  const lastActive = async (id: string) =>
    (await db.user.findUniqueOrThrow({ where: { id } })).lastActiveAt;

  it("moves forward at most once a day", async () => {
    const old = daysAgo(40);
    const user = await addUser({ lastActiveAt: old });
    const now = new Date();
    await recordLastActive(user.id, now);
    expect(await lastActive(user.id)).toEqual(now);

    const write = vi.spyOn(db.user, "updateMany");
    await recordLastActive(user.id, new Date(now.getTime() + DAY / 2));
    expect(write).not.toHaveBeenCalled();
    expect(await lastActive(user.id)).toEqual(now);

    const nextDay = new Date(now.getTime() + DAY + 1);
    await recordLastActive(user.id, nextDay);
    expect(await lastActive(user.id)).toEqual(nextDay);
  });

  it("leaves a deleted account alone", async () => {
    const old = daysAgo(40);
    const user = await addUser({ lastActiveAt: old, deletedAt: daysAgo(10) });
    await recordLastActive(user.id);
    expect(await lastActive(user.id)).toEqual(old);
  });

  it("starts a new account from today", async () => {
    const user = await addUser();
    expect(Date.now() - (await lastActive(user.id)).getTime()).toBeLessThan(60_000);
  });
});
