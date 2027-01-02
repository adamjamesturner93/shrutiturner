import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

// Totals count everyone, so they have a database of their own. See scripts/test-db.mjs.
vi.hoisted(() => {
  const url = (process.env.DATABASE_URL || "").replace(/_test$/, "_totals_test");
  if (!/^postgres(ql)?:\/\/[^/]*@(127\.0\.0\.1|localhost):\d+\/\w+_totals_test$/.test(url))
    throw new Error("Totals tests need their own local test database.");
  process.env.DATABASE_URL = process.env.DIRECT_URL = url;
});
const settings = vi.hoisted(() => ({
  ANONYMOUS_TOTALS: "on",
  PARTICIPATION_RECORDS: "on",
  DELETION_RULES: "on",
  DELETION_LIST_TOKEN: "test",
}));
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
  put: async () => {},
  del: async () => {},
  list: async () => ({ blobs: [], hasMore: false }),
}));

import { db } from "@/lib/db";
import { runDeletionRules } from "@/lib/privacy/deletion-rules";
import { deleteHealthInformation } from "@/lib/privacy/erase";
import { getTotals, saveAnonymousTotals, setAttended } from "@/lib/privacy/totals";

const date = (value: string) => new Date(`${value}T10:00:00.000Z`);

const addEvent = (on: string, data: Partial<Prisma.RetreatDateUncheckedCreateInput> = {}) => {
  const slug = randomUUID();
  return db.retreatDate.create({
    data: {
      externalDateId: slug,
      retreatSlug: slug,
      retreatTitleSnapshot: "Day of rest",
      retreatLocationSnapshot: "Stirling",
      startsAt: date(on),
      endsAt: date(on),
      capacity: 50,
      pricePence: 1000,
      depositAmountPence: 1000,
      status: "open",
      eventKind: "day_retreat",
      ...data,
    },
  });
};

type Person = { id: string; email: string };
const choose = (userId: string, agreed: boolean, on: string) =>
  db.consentChoice.create({
    data: { userId, purpose: "statistics", agreed, statement: "Test", createdAt: date(on) },
  });
/** Someone who has chosen these conditions, and agreed on this day to be counted. */
async function addPerson(conditions: string[] | null, agreedOn: string | null = "2031-01-02") {
  const user = await db.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      emailVerified: date("2031-01-01"),
      lastActiveAt: date("2031-01-01"),
    },
  });
  if (agreedOn) await choose(user.id, true, agreedOn);
  if (conditions)
    await db.healthProfile.create({
      data: {
        userId: user.id,
        declarationStatus: conditions.length ? "context_declared" : "none_declared",
        additionalNotes: "diabetes",
        lastUpdatedAt: date("2031-01-02"),
        selections: { create: conditions.map((conditionKey) => ({ conditionKey })) },
      },
    });
  return user;
}
const addPeople = async (count: number, conditions: string[] | null, agreedOn?: string | null) => {
  const people: Person[] = [];
  for (let i = 0; i < count; i += 1) people.push(await addPerson(conditions, agreedOn));
  return people;
};

const book = async (event: { id: string }, people: Array<{ id?: string; email: string }>) => {
  for (const person of people)
    await db.retreatBooking.create({
      data: {
        retreatDateId: event.id,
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
        totalPricePence: 1000,
        depositAmountPence: 1000,
        balanceAmountPence: 0,
        bookingStatus: "paid_in_full",
        bookedAt: date("2031-01-01"),
        attendees: {
          create: {
            userId: person.id,
            email: person.email,
            firstName: "Sam",
            lastName: "Lee",
            displayName: "Sam",
            isPrimary: true,
            status: "claimed",
          },
        },
      },
    });
};
/** What the daily job does, on this day. */
const runOn = (day: string) => saveAnonymousTotals({ now: date(day) });

async function clear() {
  await db.eventTotal.deleteMany();
  await db.yearTotal.deleteMany();
  await db.allTimeTotal.deleteMany();
  await db.healthTally.deleteMany();
  await db.participationPerson.deleteMany();
  await db.retreatBooking.deleteMany();
  await db.retreatDate.deleteMany();
  await db.coachingClientProfile.deleteMany();
  await db.adminActionLog.deleteMany();
  await db.user.deleteMany();
}
beforeEach(async () => {
  settings.ANONYMOUS_TOTALS = "on";
  settings.PARTICIPATION_RECORDS = "off";
  await clear();
});
afterAll(clear);

describe("each event", () => {
  it.each([
    [6, 0, 6, null],
    [2, 4, 6, null],
    [5, 4, 9, null],
    [6, 8, 14, 6],
  ])("with %i who have a condition and %i who don't", async (withIt, without, attended, shown) => {
    const event = await addEvent("2031-03-01");
    await book(event, await addPeople(withIt, ["asthma"]));
    await book(event, await addPeople(without, []));
    await runOn("2031-03-07");
    expect((await getTotals()).events).toEqual([]);
    await runOn("2031-03-08");
    expect((await getTotals()).events).toMatchObject([{ attended, withCondition: shown }]);
    // A number that can't be shown isn't saved either.
    expect((await db.eventTotal.findFirstOrThrow()).withCondition).toBe(shown);
  });

  it("leaves people who haven't agreed out of the health number, but still counts them", async () => {
    const event = await addEvent("2031-03-01");
    await book(event, await addPeople(6, ["asthma"], null));
    await book(event, await addPeople(8, []));
    await book(event, [{ email: "guest@example.test" }]);
    await runOn("2031-03-08");
    expect((await getTotals()).events).toMatchObject([{ attended: 15, withCondition: null }]);
  });

  it("counts people seen in the live room, and says a talk didn't ask about health", async () => {
    const talk = await addEvent("2031-03-01", {
      eventKind: "online_workshop",
      educationalFeatures: true,
      requiresOfferingClearance: false,
    });
    const people = await addPeople(8, ["asthma"]);
    await book(talk, people);
    const bookings = await db.retreatBooking.findMany({ take: 6 });
    for (const booking of bookings)
      await db.retreatLiveAttendance.create({
        data: {
          retreatDateId: talk.id,
          userId: booking.purchaserUserId as string,
          bookingId: booking.id,
          dailySessionId: randomUUID(),
          joinedAt: date("2031-03-01"),
          lastEventAt: date("2031-03-01"),
        },
      });
    await runOn("2031-03-08");
    expect((await getTotals()).events).toMatchObject([
      { attended: 6, fromLiveRoom: true, healthAsked: false, withCondition: null },
    ]);
  });

  it("lets Shruti say who didn't come, until it's counted", async () => {
    const [admin] = await addPeople(1, null);
    const event = await addEvent("2031-03-01");
    await book(event, await addPeople(6, []));
    const { recent } = await getTotals(date("2031-03-03"));
    expect(recent[0].guests).toHaveLength(6);
    const change = { attendeeId: recent[0].guests[0].id, came: false };
    await setAttended(admin.id, change, date("2031-03-03"));
    await runOn("2031-03-08");
    expect((await getTotals()).events[0].attended).toBe(5);
    await expect(
      setAttended(admin.id, { ...change, came: true }, date("2031-03-09"))
    ).rejects.toThrow("more than a week ago");
  });
});

describe("each year and all time", () => {
  it("counts each person once in a year and once all time, and never twice", async () => {
    const people = [...(await addPeople(6, ["asthma"])), ...(await addPeople(6, []))];
    await book(await addEvent("2031-03-01"), people);
    await book(await addEvent("2031-06-01"), people);
    await book(await addEvent("2032-06-01"), [...people, ...(await addPeople(5, ["asthma"]))]);
    await runOn("2032-01-07");
    expect((await getTotals()).years).toEqual([]);
    await runOn("2032-01-09");
    await runOn("2032-01-09");
    const first = await getTotals();
    expect(first.years).toMatchObject([
      { year: 2031, services: [{ people: 12, conditions: [{ key: "asthma", people: 6 }] }] },
    ]);
    expect(first.allTime).toMatchObject({ toYear: 2031, people: 12 });

    await runOn("2033-01-09");
    const second = await getTotals();
    expect(second.years[0]).toMatchObject({
      year: 2032,
      services: [{ people: 17, conditions: [{ key: "asthma", people: 11 }] }],
    });
    expect(second.allTime).toMatchObject({
      toYear: 2032,
      people: 17,
      conditions: [{ key: "asthma", people: 11 }],
    });
  });

  it("adds someone to the all-time health count in the year they agree, once", async () => {
    const people = [
      ...(await addPeople(5, ["asthma"], "2032-02-01")),
      ...(await addPeople(5, [], "2032-02-01")),
    ];
    await book(await addEvent("2031-03-01"), people);
    await runOn("2032-01-09");
    expect((await getTotals()).allTime).toMatchObject({ people: 10, conditions: [] });
    await book(await addEvent("2032-06-01"), people);
    await book(await addEvent("2033-06-01"), people);
    await runOn("2033-01-09");
    await runOn("2034-01-09");
    expect((await getTotals()).allTime).toMatchObject({
      people: 10,
      conditions: [{ key: "asthma", people: 5 }],
    });
  });

  it("keeps the exact running count to itself", async () => {
    await book(await addEvent("2031-03-01"), [
      ...(await addPeople(2, ["diabetes"])),
      ...(await addPeople(9, [])),
    ]);
    await runOn("2032-01-09");
    expect((await db.allTimeTotal.findFirstOrThrow()).conditionsJson).toEqual({ diabetes: 2 });
    expect((await db.yearTotal.findFirstOrThrow()).conditionsJson).toEqual({});
    expect(JSON.stringify(await getTotals())).not.toContain("iabetes");
  });

  it("leaves out someone who changed their mind before they were counted", async () => {
    const withAsthma = await addPeople(5, ["asthma"]);
    await book(await addEvent("2031-03-01"), [...withAsthma, ...(await addPeople(6, []))]);
    await choose(withAsthma[0].id, false, "2031-03-03");
    await runOn("2031-03-08");
    await runOn("2032-01-09");
    expect((await getTotals()).years[0].services[0]).toMatchObject({ people: 11, conditions: [] });
  });

  it("still counts someone whose health information was deleted before the year ended", async () => {
    const people = [...(await addPeople(5, ["asthma"])), ...(await addPeople(5, []))];
    await book(await addEvent("2031-03-01"), people);
    await runOn("2031-03-08");
    await db.$transaction(async (tx) => {
      for (const { id } of people) await deleteHealthInformation(tx, id);
    });
    await runOn("2032-01-09");
    const totals = await getTotals();
    expect(totals.years[0].services[0].conditions).toMatchObject([{ key: "asthma", people: 5 }]);
    expect(totals.allTime?.conditions).toMatchObject([{ key: "asthma", people: 5 }]);
    // The working counts go once the year is saved.
    expect(await db.healthTally.count()).toBe(0);
    expect(await db.healthCounted.count({ where: { year: { gt: 0 } } })).toBe(0);
  });

  it("counts coaching in each year it runs, and someone with two services once all time", async () => {
    const people = [...(await addPeople(5, ["asthma"])), ...(await addPeople(5, []))];
    await db.coachingClientProfile.createMany({
      data: people.map(({ id }) => ({
        userId: id,
        tier: "coaching" as const,
        status: "active" as const,
        startDate: date("2031-02-01"),
      })),
    });
    await book(await addEvent("2031-03-01"), people);
    await runOn("2031-03-08");
    await runOn("2032-01-09");
    const totals = await getTotals();
    expect(totals.years[0].services).toMatchObject([
      { service: "coaching", people: 10, conditions: [{ people: 5 }] },
      { service: "day_retreat", people: 10, conditions: [{ people: 5 }] },
    ]);
    expect(totals.allTime).toMatchObject({ people: 10, conditions: [{ people: 5 }] });
    await runOn("2033-01-09");
    expect((await getTotals()).years[0]).toMatchObject({ year: 2032, services: [{ people: 10 }] });
    expect((await getTotals()).allTime).toMatchObject({ people: 10 });
  });
});

describe("running it", () => {
  it("saves nothing while it's off", async () => {
    settings.ANONYMOUS_TOTALS = "off";
    await book(await addEvent("2031-03-01"), await addPeople(6, []));
    await runOn("2032-01-09");
    expect(await getTotals()).toMatchObject({ on: false, events: [], years: [], allTime: null });
  });

  it("holds no names, addresses or account IDs", async () => {
    const people = await addPeople(12, ["asthma"]);
    await book(await addEvent("2031-03-01"), people);
    await runOn("2032-01-09");
    const saved = JSON.stringify([
      await db.eventTotal.findMany(),
      await db.yearTotal.findMany(),
      await db.allTimeTotal.findMany(),
    ]);
    for (const { id, email } of people) {
      expect(saved).not.toContain(id);
      expect(saved).not.toContain(email);
    }
  });

  it("stops deletion when the totals can't be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    settings.PARTICIPATION_RECORDS = "on";
    const [person] = await addPeople(1, ["asthma"]);
    await book(await addEvent("2031-03-01"), [person]);
    // Makes saving the year fail part way through.
    await db.yearTotal.create({
      data: { year: 2031, service: "day_retreat", healthAsked: true, conditionsJson: {} },
    });
    await expect(runDeletionRules({ now: date("2032-01-09") })).rejects.toThrow("totals");
    expect(await db.healthProfile.count()).toBe(1);
    expect(await db.allTimeTotal.count()).toBe(0);
  });
});
