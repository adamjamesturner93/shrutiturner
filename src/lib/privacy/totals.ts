import "server-only";

import type { Prisma } from "@prisma/client";
import { HEALTH_CATEGORIES } from "@/data/health-profile-data";
import { TOTALS_CONSENT_VERSION } from "@/data/legal-documents";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { badRequest, notFound } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import {
  getChosenConditions,
  showCondition,
  showConditions,
  showPeople,
} from "@/lib/privacy/totals-rules";
import { needsExerciseChecks } from "@/lib/retreats/educational-settings";

/** Gives Shruti a week to say who didn't come. */
const WAIT_MS = 7 * 24 * 60 * 60 * 1000;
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

const personSelect = {
  id: true,
  joinedToId: true,
  userId: true,
  email: true,
  healthWithdrawnAt: true,
  records: {
    where: { type: { in: ["activity", "health_declaration", "acceptance"] } },
    select: { type: true, sourceKey: true, occurredAt: true, endsAt: true, dataJson: true },
  },
} satisfies Prisma.ParticipationPersonSelect;
type Row = Prisma.ParticipationPersonGetPayload<{ select: typeof personSelect }>;

/** One person, including any records that Shruti confirmed are also them. Never saved. */
type Person = {
  userIds: Set<string>;
  emails: Set<string>;
  activities: Array<{
    service: string;
    attendeeId: string | null;
    /** They were seen in the live room, even if that record has since been deleted. */
    joinedRoom: boolean;
    from: Date;
    to: Date | null;
  }>;
  declarations: Array<{ at: Date; conditions: string[] }>;
  /** When they agreed that their health information may be counted. */
  agreedAt: Date | null;
};

const asObject = (value: unknown) => (value || {}) as Record<string, unknown>;

/** The only place that decides whose health information may be counted. */
function getAgreedAt(rows: Row[]) {
  if (!TOTALS_CONSENT_VERSION) return null;
  const withdrawnAt = Math.max(...rows.map((row) => row.healthWithdrawnAt?.getTime() || 0));
  const agreed = rows
    .flatMap(({ records }) => records)
    .filter(({ type, dataJson, occurredAt }) => {
      const { agreement, version, acceptedBy } = asObject(dataJson);
      return (
        type === "acceptance" &&
        agreement === "health_data" &&
        String(version) >= TOTALS_CONSENT_VERSION &&
        // Someone else can't agree to this for them.
        acceptedBy !== "the person who paid" &&
        occurredAt.getTime() > withdrawnAt
      );
    })
    .map(({ occurredAt }) => occurredAt.getTime());
  return agreed.length ? new Date(Math.min(...agreed)) : null;
}

async function loadPeople() {
  const groups = new Map<string, Row[]>();
  for (const row of await db.participationPerson.findMany({ select: personSelect })) {
    const main = row.joinedToId || row.id;
    groups.set(main, [...(groups.get(main) || []), row]);
  }
  const people = [...groups.values()].map((rows): Person => {
    const records = rows.flatMap((row) => row.records);
    return {
      userIds: new Set(rows.flatMap(({ userId }) => userId || [])),
      emails: new Set(rows.map(({ email }) => email)),
      activities: records
        .filter(({ type }) => type === "activity")
        .map(({ sourceKey, occurredAt, endsAt, dataJson }) => ({
          service: String(asObject(dataJson).kind),
          attendeeId: sourceKey.startsWith("event-place:")
            ? sourceKey.slice("event-place:".length)
            : null,
          joinedRoom: Array.isArray(asObject(dataJson).attendance),
          from: occurredAt,
          to: endsAt,
        })),
      declarations: records
        .filter(({ type }) => type === "health_declaration")
        .map(({ occurredAt, dataJson }) => ({
          at: occurredAt,
          conditions: getChosenConditions(asObject(dataJson).declaration),
        }))
        .sort((a, b) => b.at.getTime() - a.at.getTime()),
      agreedAt: getAgreedAt(rows),
    };
  });
  const byUser = new Map(people.flatMap((p) => [...p.userIds].map((id) => [id, p] as const)));
  const byEmail = new Map(people.flatMap((p) => [...p.emails].map((e) => [e, p] as const)));
  const byAttendee = new Map(
    people.flatMap((p) =>
      p.activities.flatMap((a) => (a.attendeeId ? [[a.attendeeId, p] as const] : []))
    )
  );
  return { people, byUser, byEmail, byAttendee };
}
type People = Awaited<ReturnType<typeof loadPeople>>;

/** What they had chosen by then, or null if they weren't asked or haven't agreed to be counted. */
function getConditions(person: Person | undefined, by: Date) {
  if (!person?.agreedAt || person.agreedAt > by) return null;
  return person.declarations.find(({ at }) => at <= by)?.conditions ?? null;
}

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

/** The live room knows who joined an online event. Otherwise it's everyone with a place who came. */
function getAttendance(event: Event, people: People) {
  const joined = new Set(event.liveAttendance.map(({ userId }) => userId));
  const guests = event.bookings.flatMap(({ attendees }) => attendees);
  const joinedRoom = (guest: (typeof guests)[number]) =>
    Boolean(guest.userId && joined.has(guest.userId)) ||
    Boolean(
      people.byAttendee
        .get(guest.id)
        ?.activities.some((activity) => activity.attendeeId === guest.id && activity.joinedRoom)
    );
  const fromLiveRoom = event.eventKind === "online_workshop" && guests.some(joinedRoom);
  const came = guests.filter((guest) =>
    fromLiveRoom ? joinedRoom(guest) : guest.status !== "cancelled" && !guest.didNotAttendAt
  );
  // Extra guests whose details were never given still had a place.
  const unnamed = fromLiveRoom
    ? 0
    : event.bookings.reduce(
        (sum, { attendeeCount, attendees }) => sum + Math.max(0, attendeeCount - attendees.length),
        0
      );
  const missed = guests.filter((guest) => !came.includes(guest));
  return { fromLiveRoom, came, missed, count: came.length + unnamed };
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

async function saveEventTotals(events: Event[], people: People) {
  for (const event of events) {
    const { came, count, fromLiveRoom } = getAttendance(event, people);
    const healthAsked = needsExerciseChecks(event);
    const counted = came
      .map(({ id }) => getConditions(people.byAttendee.get(id), event.endsAt))
      .filter((conditions) => conditions !== null);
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

/** Everyone who came to a talk, by person. Talks have no lasting record, so bookings are used. */
const findTalkGuests = (events: Event[], people: People) =>
  events
    .filter((event) => !needsExerciseChecks(event))
    .flatMap((event) =>
      getAttendance(event, people).came.map(({ userId, email }) => {
        const address = email.trim().toLowerCase();
        return {
          year: event.startsAt.getUTCFullYear(),
          person:
            (userId && people.byUser.get(userId)) ||
            people.byEmail.get(address) ||
            userId ||
            address,
        };
      })
    );

const countConditions = (lists: string[][]) => {
  const counts: Record<string, number> = {};
  for (const key of lists.flat()) counts[key] = (counts[key] || 0) + 1;
  return counts;
};

async function saveYear(year: number, events: Event[], people: People) {
  const from = startOfYear(year);
  const to = startOfYear(year + 1);
  const lastMoment = new Date(to.getTime() - 1);
  const before = events.filter(({ startsAt }) => startsAt < to);
  const talks = findTalkGuests(before, people);
  const missed = new Set(
    before.flatMap((event) => getAttendance(event, people).missed.map(({ id }) => id))
  );
  const activitiesIn = (person: Person, start: Date, end: Date) =>
    person.activities.filter(
      (a) => a.from < end && (!a.to || a.to >= start) && !(a.attendeeId && missed.has(a.attendeeId))
    );

  const services = new Map<string, Set<Person | string>>();
  const add = (service: string, person: Person | string) =>
    services.set(service, (services.get(service) || new Set()).add(person));
  for (const person of people.people)
    for (const { service } of activitiesIn(person, from, to)) add(service, person);
  for (const talk of talks) if (talk.year === year) add("talk", talk.person);

  const rows = [...services].map(([service, members]) => {
    const asked = [...members]
      .map((person) => (typeof person === "string" ? null : getConditions(person, lastMoment)))
      .filter((conditions) => conditions !== null);
    const healthAsked = service !== "talk";
    return {
      year,
      service,
      people: showPeople(members.size),
      healthAsked,
      conditionsJson: healthAsked ? showConditions(countConditions(asked), asked.length) : {},
    };
  });

  const everyone = new Set([...services.values()].flatMap((members) => [...members]));
  const earlierTalks = new Set(talks.filter((t) => t.year < year).map(({ person }) => person));
  const isNew = (person: Person | string) =>
    !earlierTalks.has(person) &&
    (typeof person === "string" ||
      !activitiesIn(person, new Date(0), from).some((activity) => activity.from < from));
  /** Someone already supported is added to the health count in the first year they can be. */
  const canCountHealthIn = (person: Person, y: number) =>
    activitiesIn(person, startOfYear(y), startOfYear(y + 1)).length > 0 &&
    getConditions(person, new Date(startOfYear(y + 1).getTime() - 1)) !== null;
  const isNewToHealth = (person: Person) => {
    if (!person.agreedAt || !canCountHealthIn(person, year)) return false;
    for (let y = person.agreedAt.getUTCFullYear(); y < year; y += 1)
      if (canCountHealthIn(person, y)) return false;
    return true;
  };
  const newHealth = [...everyone]
    .filter((person): person is Person => typeof person !== "string" && isNewToHealth(person))
    .map((person) => getConditions(person, lastMoment) || []);

  // All together, so a failure part way through can't count anyone twice.
  await db.$transaction(async (tx) => {
    const sofar = await tx.allTimeTotal.findUnique({ where: { id: "default" } });
    if (sofar && sofar.lastYear >= year) return;
    await tx.yearTotal.createMany({ data: rows });
    const conditions = { ...(sofar?.conditionsJson as Record<string, number> | undefined) };
    for (const [key, count] of Object.entries(countConditions(newHealth)))
      conditions[key] = (conditions[key] || 0) + count;
    const data = {
      lastYear: year,
      people: (sofar?.people || 0) + [...everyone].filter(isNew).length,
      healthPeople: (sofar?.healthPeople || 0) + newHealth.length,
      conditionsJson: conditions,
    };
    await tx.allTimeTotal.upsert({
      where: { id: "default" },
      create: data,
      update: data,
    });
  });
}

async function findFirstYear() {
  const [activity, event] = await Promise.all([
    db.participationRecord.findFirst({
      where: { type: "activity" },
      orderBy: { occurredAt: "asc" },
      select: { occurredAt: true },
    }),
    db.retreatDate.findFirst({
      where: { bookings: { some: { bookingStatus: { in: [...HELD_PLACE] } } } },
      orderBy: { startsAt: "asc" },
      select: { startsAt: true },
    }),
  ]);
  const dates = [activity?.occurredAt, event?.startsAt].flatMap((date) => date || []);
  return dates.length ? Math.min(...dates.map((date) => date.getUTCFullYear())) : null;
}

/**
 * Saves any totals that are due. They hold no names or account IDs. Running it again changes
 * nothing, because each event and year is saved once.
 */
export async function saveAnonymousTotals({ now = new Date() }: { now?: Date } = {}) {
  if (!areTotalsOn()) return { on: false, events: 0, years: 0 };
  if (env.PARTICIPATION_RECORDS !== "on")
    throw new Error("ANONYMOUS_TOTALS needs PARTICIPATION_RECORDS to be on");
  const saved = await db.eventTotal.findMany({ select: { retreatDateId: true } });
  const savedIds = new Set(saved.map(({ retreatDateId }) => retreatDateId));
  const events = await loadEvents(now);
  const ended = new Date(now.getTime() - WAIT_MS);
  const due = events.filter(({ id, endsAt }) => endsAt <= ended && !savedIds.has(id));

  // A week into January, so the year's last events have had their week too.
  const lastEnded = ended.getUTCFullYear() - 1;
  const counted = await db.allTimeTotal.findUnique({ where: { id: "default" } });
  const first = counted ? counted.lastYear + 1 : ((await findFirstYear()) ?? lastEnded + 1);
  if (!due.length && first > lastEnded) return { on: true, events: 0, years: 0 };

  const people = await loadPeople();
  await saveEventTotals(due, people);
  for (let year = first; year <= lastEnded; year += 1) await saveYear(year, events, people);
  return { on: true, events: due.length, years: Math.max(0, lastEnded - first + 1) };
}

const CONDITION_LABELS = HEALTH_CATEGORIES.flatMap(({ items }) => items);
const listConditions = (value: Prisma.JsonValue) => {
  const counts = asObject(value) as Record<string, number>;
  return CONDITION_LABELS.filter(({ key }) => counts[key]).map(({ key, label }) => ({
    key,
    label: key.endsWith("_pain_injury") ? `${label} pain or injury` : label,
    people: counts[key],
  }));
};

/** What Shruti can see. The exact running count never leaves this function. */
export async function getTotals(now = new Date()) {
  const [events, years, allTime, recent] = await Promise.all([
    db.eventTotal.findMany({ orderBy: { startsAt: "desc" } }),
    db.yearTotal.findMany({ orderBy: [{ year: "desc" }, { service: "asc" }] }),
    db.allTimeTotal.findUnique({ where: { id: "default" } }),
    db.retreatDate.findMany({
      where: {
        eventKind: { not: "online_workshop" },
        status: { notIn: ["draft", "cancelled"] },
        startsAt: { lte: now },
        endsAt: { gt: new Date(now.getTime() - WAIT_MS) },
        bookings: { some: { bookingStatus: { in: [...HELD_PLACE] } } },
      },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        retreatTitleSnapshot: true,
        endsAt: true,
        bookings: {
          where: { bookingStatus: { in: [...HELD_PLACE] } },
          select: {
            attendees: {
              where: { status: { not: "cancelled" } },
              select: { id: true, firstName: true, lastName: true, didNotAttendAt: true },
              orderBy: { firstName: "asc" },
            },
          },
        },
      },
    }),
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
    recent: areTotalsOn()
      ? recent.map((event) => ({
          id: event.id,
          title: event.retreatTitleSnapshot,
          countedOn: new Date(event.endsAt.getTime() + WAIT_MS),
          guests: event.bookings.flatMap(({ attendees }) =>
            attendees.map(({ id, firstName, lastName, didNotAttendAt }) => ({
              id,
              name: `${firstName} ${lastName}`.trim(),
              came: !didNotAttendAt,
            }))
          ),
        }))
      : [],
  };
}

/** For in-person events, where nothing records who came. Only until the event is counted. */
export async function setAttended(
  actorUserId: string,
  input: { attendeeId: string; came: boolean },
  now = new Date()
) {
  const attendee = await db.retreatAttendee.findUnique({
    where: { id: input.attendeeId },
    select: { booking: { select: { retreatDate: { select: { id: true, startsAt: true } } } } },
  });
  if (!attendee) throw notFound("That booking no longer exists.");
  const event = attendee.booking.retreatDate;
  if (event.startsAt > now) throw badRequest("This event hasn't started yet.");
  if (await db.eventTotal.findUnique({ where: { retreatDateId: event.id } }))
    throw badRequest("This event has already been counted, so it can't be changed.");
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
