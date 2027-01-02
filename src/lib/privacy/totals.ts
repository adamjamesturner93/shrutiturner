import "server-only";

import type { Prisma } from "@prisma/client";
import { HEALTH_CATEGORIES } from "@/data/health-profile-data";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { badRequest, notFound } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { ATTENDANCE_WAIT_MS, knowsWhoJoined, tookPart } from "@/lib/privacy/attendance";
import { findAgreed } from "@/lib/privacy/choices";
import { REDACTED_EMAIL } from "@/lib/privacy/participation";
import {
  getChosenConditions,
  showCondition,
  showConditions,
  showPeople,
} from "@/lib/privacy/totals-rules";
import { needsExerciseChecks } from "@/lib/retreats/educational-settings";

const HELD_PLACE = ["deposit_paid", "balance_due", "paid_in_full"] as const;

const SERVICES: Record<string, string> = {
  coaching: "Coaching",
  residential_retreat: "Residential retreats",
  day_retreat: "Day retreats",
  in_person_workshop: "In-person workshops",
  online_workshop: "Online workshops",
  talk: "Talks without exercise",
};

const areTotalsOn = () => env.ANONYMOUS_TOTALS === "on";

const startOfYear = (year: number) => new Date(Date.UTC(year, 0, 1));

const eventSelect = {
  id: true,
  retreatTitleSnapshot: true,
  retreatType: true,
  eventKind: true,
  startsAt: true,
  endsAt: true,
  educationalFeatures: true,
  requiresOfferingClearance: true,
  liveAttendance: { select: { userId: true } },
  bookings: {
    where: { bookingStatus: { in: [...HELD_PLACE] } },
    select: {
      attendeeCount: true,
      attendees: {
        select: { id: true, userId: true, email: true, status: true, didNotAttendAt: true },
      },
    },
  },
} satisfies Prisma.RetreatDateSelect;
type Event = Prisma.RetreatDateGetPayload<{ select: typeof eventSelect }>;

const serviceOf = (event: Event) => (needsExerciseChecks(event) ? event.eventKind : "talk");

/** Deleted accounts and payments have no address of their own, so they can't be told apart. */
const isRedacted = (email: string) => email.endsWith(REDACTED_EMAIL);

type Guest = Event["bookings"][number]["attendees"][number];
/** The account with each confirmed address, for guests who booked without logging in. */
type Accounts = Map<string, string>;

async function findAccounts(events: Event[]): Promise<Accounts> {
  const emails = events.flatMap(({ bookings }) =>
    bookings.flatMap(({ attendees }) =>
      attendees.filter(({ userId }) => !userId).map(({ email }) => email.trim().toLowerCase())
    )
  );
  const users = await db.user.findMany({
    where: {
      email: { in: [...new Set(emails)], mode: "insensitive" },
      emailVerified: { not: null },
    },
    select: { id: true, email: true },
  });
  return new Map(users.map(({ id, email }) => [email.trim().toLowerCase(), id]));
}

/** The same for each place one person had. Only used while counting, and never saved. */
function personOf({ id, userId, email }: Guest, accounts: Accounts) {
  if (userId) return userId;
  if (isRedacted(email)) return id;
  const address = email.trim().toLowerCase();
  return accounts.get(address) || address;
}

function getAttendance(event: Event) {
  const guests = event.bookings.flatMap(({ attendees }) => attendees);
  const fromLiveRoom = knowsWhoJoined(event);
  const came = guests.filter((guest) => tookPart(event, guest));
  // Extra guests whose details were never given still had a place.
  const unnamed = fromLiveRoom
    ? 0
    : event.bookings.reduce(
        (sum, { attendeeCount, attendees }) => sum + Math.max(0, attendeeCount - attendees.length),
        0
      );
  return { fromLiveRoom, came, count: came.length + unnamed };
}

const loadEvents = (before: Date) =>
  db.retreatDate.findMany({
    where: {
      startsAt: { lt: before },
      status: { notIn: ["draft", "cancelled"] },
      bookings: { some: { bookingStatus: { in: [...HELD_PLACE] } } },
    },
    select: eventSelect,
  });

const startedCoaching = {
  OR: [{ startDate: { not: null } }, { status: { in: ["active", "paused", "completed"] } }],
} satisfies Prisma.CoachingClientProfileWhereInput;

async function loadCoaching(now: Date) {
  const clients = await db.coachingClientProfile.findMany({
    where: startedCoaching,
    select: {
      userId: true,
      startDate: true,
      createdAt: true,
      completedAt: true,
      updatedAt: true,
      status: true,
      user: { select: { deletedAt: true } },
    },
  });
  return clients
    .map(({ userId, user, ...client }) => ({
      userId,
      from: client.startDate || client.createdAt,
      to:
        user.deletedAt ||
        (client.status === "completed" ? client.completedAt || client.updatedAt : null),
    }))
    .filter(({ from }) => from <= now);
}
type Coaching = Awaited<ReturnType<typeof loadCoaching>>;

/**
 * What people who ticked the optional box have chosen from the website's list. Nobody else's
 * health information is read.
 */
async function loadConditions(now: Date) {
  const agreed = await findAgreed("statistics", now);
  const profiles = await db.healthProfile.findMany({
    where: {
      userId: { in: [...agreed] },
      user: { deletedAt: null },
    },
    select: { userId: true, selections: { select: { conditionKey: true } } },
  });
  return new Map(
    profiles.map(({ userId, selections }) => [
      userId,
      getChosenConditions({ conditions: selections }),
    ])
  );
}
type Conditions = Awaited<ReturnType<typeof loadConditions>>;

async function saveEventTotals(events: Event[], conditions: Conditions, accounts: Accounts) {
  for (const event of events) {
    const { came, count, fromLiveRoom } = getAttendance(event);
    const healthAsked = needsExerciseChecks(event);
    const counted = came.flatMap((guest) => {
      const chosen = conditions.get(personOf(guest, accounts));
      return chosen ? [chosen] : [];
    });
    await db.eventTotal.createMany({
      data: {
        retreatDateId: event.id,
        title: event.retreatTitleSnapshot,
        service: serviceOf(event),
        startsAt: event.startsAt,
        attended: showPeople(count),
        fromLiveRoom,
        healthAsked,
        withCondition: healthAsked
          ? showCondition(counted.filter(({ length }) => length).length, counted.length)
          : null,
      },
      skipDuplicates: true,
    });
  }
}

const addConditions = (counts: Record<string, number>, keys: string[]) => {
  const next = { ...counts };
  for (const key of keys) next[key] = (next[key] || 0) + 1;
  return next;
};

/** For the hidden all-time count, kept beside each year's until the year is saved. */
const FIRST_TIME = "first_time";
const EVER = { year: 0, service: "ever" };

/**
 * Adds people to this year's running counts as soon as they've taken part, because their health
 * information may be deleted before the year ends. Each is added once a year for each service.
 */
async function addToTallies(
  years: number[],
  events: Event[],
  coaching: Coaching,
  conditions: Conditions,
  accounts: Accounts
) {
  const due: Array<{ userId: string; year: number; service: string }> = [];
  for (const event of events.filter(needsExerciseChecks))
    for (const guest of getAttendance(event).came)
      due.push({
        userId: personOf(guest, accounts),
        year: event.startsAt.getUTCFullYear(),
        service: serviceOf(event),
      });
  for (const { userId, from, to } of coaching)
    for (const year of years)
      if (from < startOfYear(year + 1) && (!to || to >= startOfYear(year)))
        due.push({ userId, year, service: "coaching" });

  await db.$transaction(
    async (tx) => {
      // Two runs at once would otherwise overwrite each other's counts.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('health-tally'))`;
      const last = await tx.allTimeTotal.findUnique({ where: { id: "default" } });
      const add = async (year: number, service: string, chosen: string[]) => {
        const id = { year_service: { year, service } };
        const tally = await tx.healthTally.findUnique({ where: id });
        const data = {
          asked: (tally?.asked || 0) + 1,
          conditionsJson: addConditions(
            (tally?.conditionsJson || {}) as Record<string, number>,
            chosen
          ),
        };
        await tx.healthTally.upsert({
          where: id,
          create: { year, service, ...data },
          update: data,
        });
      };
      for (const { userId, year, service } of due.sort((a, b) => a.year - b.year)) {
        const chosen = conditions.get(userId);
        if (!chosen || !years.includes(year) || (last && year <= last.lastYear)) continue;
        const isNew = async (where: { year: number; service: string }) =>
          (
            await tx.healthCounted.createMany({
              data: { userId, ...where },
              skipDuplicates: true,
            })
          ).count > 0;
        if (await isNew({ year, service })) await add(year, service, chosen);
        if (await isNew(EVER)) await add(year, FIRST_TIME, chosen);
      }
    },
    { timeout: 60_000, maxWait: 10_000 }
  );
}

async function saveYear(year: number, events: Event[], coaching: Coaching, accounts: Accounts) {
  const from = startOfYear(year);
  const to = startOfYear(year + 1);
  const services = new Map<string, Set<string>>();
  const earlier = new Set<string>();
  const add = (service: string, person: string) =>
    services.set(service, (services.get(service) || new Set()).add(person));
  for (const event of events.filter(({ startsAt }) => startsAt < to))
    for (const guest of getAttendance(event).came) {
      const person = personOf(guest, accounts);
      if (event.startsAt < from) earlier.add(person);
      else add(serviceOf(event), person);
    }
  for (const client of coaching) {
    if (client.from < from) earlier.add(client.userId);
    if (client.from < to && (!client.to || client.to >= from)) add("coaching", client.userId);
  }
  const everyone = new Set([...services.values()].flatMap((members) => [...members]));

  // All together, so a failure part way through can't count anyone twice.
  await db.$transaction(async (tx) => {
    const sofar = await tx.allTimeTotal.findUnique({ where: { id: "default" } });
    if (sofar && sofar.lastYear >= year) return;
    const tallies = new Map(
      (await tx.healthTally.findMany({ where: { year } })).map((tally) => [
        tally.service,
        { asked: tally.asked, conditions: tally.conditionsJson as Record<string, number> },
      ])
    );
    const none = { asked: 0, conditions: {} as Record<string, number> };
    await tx.yearTotal.createMany({
      data: [...services].map(([service, members]) => {
        const { asked, conditions } = tallies.get(service) || none;
        const healthAsked = service !== "talk";
        return {
          year,
          service,
          people: showPeople(members.size),
          healthAsked,
          conditionsJson: healthAsked ? showConditions(conditions, asked) : {},
        };
      }),
    });
    const firstTime = tallies.get(FIRST_TIME) || none;
    const conditions = { ...(sofar?.conditionsJson as Record<string, number> | undefined) };
    for (const [key, count] of Object.entries(firstTime.conditions))
      conditions[key] = (conditions[key] || 0) + count;
    const data = {
      lastYear: year,
      people: (sofar?.people || 0) + [...everyone].filter((person) => !earlier.has(person)).length,
      healthPeople: (sofar?.healthPeople || 0) + firstTime.asked,
      conditionsJson: conditions,
    };
    await tx.allTimeTotal.upsert({ where: { id: "default" }, create: data, update: data });
    await tx.healthTally.deleteMany({ where: { year } });
    await tx.healthCounted.deleteMany({ where: { year } });
  });
}

async function findFirstYear() {
  const [client, event] = await Promise.all([
    db.coachingClientProfile.findFirst({
      where: { startDate: { not: null } },
      orderBy: { startDate: "asc" },
      select: { startDate: true },
    }),
    db.retreatDate.findFirst({
      where: { bookings: { some: { bookingStatus: { in: [...HELD_PLACE] } } } },
      orderBy: { startsAt: "asc" },
      select: { startsAt: true },
    }),
  ]);
  const dates = [client?.startDate, event?.startsAt].flatMap((date) => date || []);
  return dates.length ? Math.min(...dates.map((date) => date.getUTCFullYear())) : null;
}

/**
 * Saves any totals that are due. They hold no names or account IDs. Running it again changes
 * nothing, because each event and year is saved once.
 */
export async function saveAnonymousTotals({ now = new Date() }: { now?: Date } = {}) {
  if (!areTotalsOn()) return { on: false, events: 0, years: 0 };
  const saved = await db.eventTotal.findMany({ select: { retreatDateId: true } });
  const savedIds = new Set(saved.map(({ retreatDateId }) => retreatDateId));
  const events = await loadEvents(now);
  const ended = new Date(now.getTime() - ATTENDANCE_WAIT_MS);
  const finished = events.filter(({ endsAt }) => endsAt <= ended);
  const due = finished.filter(({ id }) => !savedIds.has(id));

  // A week into January, so the year's last events have had their week too.
  const lastEnded = ended.getUTCFullYear() - 1;
  const counted = await db.allTimeTotal.findUnique({ where: { id: "default" } });
  const first = counted ? counted.lastYear + 1 : ((await findFirstYear()) ?? lastEnded + 1);
  const thisYear = now.getUTCFullYear();
  const open = Array.from({ length: Math.max(0, thisYear - first + 1) }, (_, i) => first + i);

  const accounts = await findAccounts(events);
  const conditions = await loadConditions(now);
  const coaching = await loadCoaching(now);
  await saveEventTotals(due, conditions, accounts);
  await addToTallies(open, finished, coaching, conditions, accounts);
  for (let year = first; year <= lastEnded; year += 1)
    await saveYear(year, events, coaching, accounts);
  return { on: true, events: due.length, years: Math.max(0, lastEnded - first + 1) };
}

const CONDITION_LABELS = HEALTH_CATEGORIES.flatMap(({ items }) => items);
const asObject = (value: unknown) => (value || {}) as Record<string, unknown>;
const listConditions = (value: Prisma.JsonValue) => {
  const counts = asObject(value) as Record<string, number>;
  return CONDITION_LABELS.filter(({ key }) => counts[key]).map(({ key, label }) => ({
    key,
    label: key.endsWith("_pain_injury") ? `${label} pain or injury` : label,
    people: counts[key],
  }));
};

/** Who came matters to both the totals and the lasting records. */
const needsAttendance = () => areTotalsOn() || env.PARTICIPATION_RECORDS === "on";

/** Events in the last week where nothing recorded who came, so Shruti is asked. */
export async function findEventsToCheck(now = new Date()) {
  if (!needsAttendance()) return [];
  const events = await db.retreatDate.findMany({
    where: {
      status: { notIn: ["draft", "cancelled"] },
      startsAt: { lte: now },
      endsAt: { gt: new Date(now.getTime() - ATTENDANCE_WAIT_MS) },
    },
    orderBy: { startsAt: "asc" },
    select: {
      id: true,
      retreatTitleSnapshot: true,
      eventKind: true,
      startsAt: true,
      endsAt: true,
      liveAttendance: { select: { userId: true } },
      bookings: {
        where: {
          OR: [
            { bookingStatus: { in: [...HELD_PLACE] } },
            { bookingStatus: { in: ["cancelled", "refunded"] }, cancelledAt: { not: null } },
          ],
        },
        select: {
          cancelledAt: true,
          bookingStatus: true,
          attendees: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              status: true,
              didNotAttendAt: true,
            },
            orderBy: { firstName: "asc" },
          },
        },
      },
    },
  });
  return events
    .filter((event) => event.eventKind !== "online_workshop" || event.endsAt <= now)
    .filter((event) => !knowsWhoJoined(event))
    .map((event) => ({
      id: event.id,
      title: event.retreatTitleSnapshot,
      endsAt: event.endsAt,
      checkBy: new Date(event.endsAt.getTime() + ATTENDANCE_WAIT_MS),
      guests: event.bookings
        // Someone who cancelled after it began may still have taken part.
        .filter(({ cancelledAt }) => !cancelledAt || cancelledAt > event.startsAt)
        .flatMap(({ cancelledAt, attendees }) =>
          attendees
            .filter(({ status }) => cancelledAt || status !== "cancelled")
            .map(({ id, firstName, lastName, didNotAttendAt }) => ({
              id,
              name: `${firstName} ${lastName}`.trim(),
              came: !didNotAttendAt,
            }))
        ),
    }))
    .filter(({ guests }) => guests.length);
}

/** What Shruti can see. The exact running count never leaves this function. */
export async function getTotals(now = new Date()) {
  const [events, years, allTime, recent] = await Promise.all([
    db.eventTotal.findMany({ orderBy: { startsAt: "desc" } }),
    db.yearTotal.findMany({ orderBy: [{ year: "desc" }, { service: "asc" }] }),
    db.allTimeTotal.findUnique({ where: { id: "default" } }),
    findEventsToCheck(now),
  ]);
  const serviceName = (service: string) => SERVICES[service] || service;
  return {
    on: areTotalsOn(),
    events: events.map((event) => ({
      id: event.retreatDateId,
      title: event.title,
      startsAt: event.startsAt,
      attended: event.attended,
      fromLiveRoom: event.fromLiveRoom,
      healthAsked: event.healthAsked,
      withCondition: event.withCondition,
    })),
    years: [...new Set(years.map(({ year }) => year))].map((year) => ({
      year,
      services: years
        .filter((row) => row.year === year)
        .map((row) => ({
          service: row.service,
          name: serviceName(row.service),
          people: row.people,
          healthAsked: row.healthAsked,
          conditions: listConditions(row.conditionsJson),
        })),
    })),
    allTime: allTime && {
      toYear: allTime.lastYear,
      people: showPeople(allTime.people),
      conditions: listConditions(
        showConditions(allTime.conditionsJson as Record<string, number>, allTime.healthPeople)
      ),
    },
    recent,
  };
}

/** Where nothing recorded who came. Only for a week, because records and totals are saved then. */
export async function setAttended(
  actorUserId: string,
  input: { attendeeId: string; came: boolean },
  now = new Date()
) {
  const attendee = await db.retreatAttendee.findUnique({
    where: { id: input.attendeeId },
    select: {
      booking: { select: { retreatDate: { select: { id: true, startsAt: true, endsAt: true } } } },
    },
  });
  if (!attendee) throw notFound("That booking no longer exists.");
  const event = attendee.booking.retreatDate;
  if (event.startsAt > now) throw badRequest("This event hasn't started yet.");
  if (event.endsAt.getTime() <= now.getTime() - ATTENDANCE_WAIT_MS)
    throw badRequest("This event ended more than a week ago, so it can't be changed.");
  await db.$transaction(async (tx) => {
    await tx.retreatAttendee.update({
      where: { id: input.attendeeId },
      data: { didNotAttendAt: input.came ? null : now },
    });
    await createAdminActionLog(
      {
        actorUserId,
        actionType: input.came ? "attendee_came" : "attendee_did_not_come",
        targetType: "retreat_attendee",
        targetId: input.attendeeId,
      },
      tx
    );
  });
}
