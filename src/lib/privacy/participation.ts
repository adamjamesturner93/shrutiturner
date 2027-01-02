import "server-only";

import { createHash } from "node:crypto";
import type { ParticipationRecordType, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { addMonths } from "@/lib/privacy/activity";
import { ATTENDANCE_WAIT_MS, knowsWhoJoined, tookPart } from "@/lib/privacy/attendance";
import { RETENTION } from "@/lib/privacy/periods";

/** Bookings in these states held a place. A cancelled one counts only if the event had started. */
const HELD_PLACE = ["deposit_paid", "balance_due", "paid_in_full"] as const;
const CANCELLED = ["cancelled", "refunded"] as const;
export const REDACTED_EMAIL = "@redacted.invalid";

type Tx = Prisma.TransactionClient;

type Contact = {
  userId: string | null;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  dob: Date | null;
};

type Copy = {
  type: ParticipationRecordType;
  sourceKey: string;
  occurredAt: Date;
  data: Prisma.InputJsonObject;
};

type Counts = {
  activities: number;
  peopleAdded: number;
  recordsAdded: number;
  needsReview: number;
  guestsWithoutDetails: number;
  failed: number;
};

const normaliseEmail = (email: string) => email.trim().toLowerCase();

const toNameKey = (...parts: Array<string | null | undefined>) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/\s+/g, " ");

/** Identifies one version of something that can change, so that every version is kept. */
const versionOf = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;

const sameName = (a: string, b: string) => !a || !b || a === b;

/**
 * Finds or adds the person. Joins records only on the same account, or the same confirmed email and
 * name. Anything less certain stays separate and is marked for review.
 */
async function resolvePerson(tx: Tx, contact: Contact) {
  const email = normaliseEmail(contact.email);
  let { userId } = contact;
  const user = await tx.user.findFirst({
    where: userId
      ? { id: userId }
      : { email: { equals: email, mode: "insensitive" }, emailVerified: { not: null } },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      firstName: true,
      lastName: true,
      dob: true,
      deletedAt: true,
    },
  });
  const account = user && !user.deletedAt ? user : null;
  const nameKey = toNameKey(contact.firstName, contact.lastName);
  const accountName = toNameKey(account?.firstName, account?.lastName);
  const nameMatchesAccount = Boolean(account) && sameName(nameKey, accountName);
  if (!userId && account && nameMatchesAccount) userId = account.id;

  const details = {
    firstName: (userId && account?.firstName) || contact.firstName,
    lastName: (userId && account?.lastName) || contact.lastName,
    phone: contact.phone,
    dob: (userId && account?.dob) || contact.dob,
  };
  const personEmail = userId && account ? normaliseEmail(account.email) : email;
  const personName = toNameKey(details.firstName, details.lastName);

  const known = userId ? await tx.participationPerson.findUnique({ where: { userId } }) : null;
  const sameEmail = await tx.participationPerson.findMany({
    where: { email: personEmail, ...(known ? { id: { not: known.id } } : {}) },
    orderBy: { createdAt: "asc" },
  });
  // Someone recorded as a guest who has since made an account with that confirmed email.
  const earlierGuest = sameEmail.filter(
    (person) => !person.userId && person.nameKey && person.nameKey === personName
  );
  const canJoin = !userId || Boolean(account?.emailVerified);

  let person = known;
  if (!person && canJoin && earlierGuest.length === 1) person = earlierGuest[0];
  if (person) {
    if (known && canJoin) {
      for (const guest of earlierGuest) {
        await tx.participationRecord.updateMany({
          where: { personId: guest.id },
          data: { personId: known.id },
        });
        // Carry over anything Shruti confirmed about the guest record.
        await tx.participationPerson.updateMany({
          where: { joinedToId: guest.id, id: { not: known.id } },
          data: { joinedToId: known.id },
        });
        if (guest.joinedToId && guest.joinedToId !== known.id && !known.joinedToId) {
          known.joinedToId = guest.joinedToId;
          await tx.participationPerson.update({
            where: { id: known.id },
            data: { joinedToId: guest.joinedToId },
          });
        }
        await tx.participationPerson.delete({ where: { id: guest.id } });
      }
    }
    const updated = await tx.participationPerson.update({
      where: { id: person.id },
      data: {
        userId: person.userId || userId,
        // Keep what is already known when the newer booking or account leaves it out.
        firstName: details.firstName || person.firstName,
        lastName: details.lastName || person.lastName,
        nameKey: personName || person.nameKey,
        phone: details.phone || person.phone,
        dob: details.dob || person.dob,
        ...(userId && account ? { email: personEmail } : {}),
      },
    });
    return { person: updated, added: false };
  }

  const uncertain = sameEmail.length > 0 || Boolean(!userId && account && !nameMatchesAccount);
  const created = await tx.participationPerson.create({
    data: {
      ...details,
      userId,
      email: personEmail,
      nameKey: personName,
      needsReview: uncertain,
      reviewReason: uncertain ? "Another person uses the same email address" : null,
    },
  });
  return { person: created, added: true };
}

type ActivityRow = { id: string; sourceKey: string; personId: string };

/** Each activity has its own copies, so that they can all go 3 years after it ended. */
async function addCopies(tx: Tx, activity: ActivityRow, copies: Copy[]) {
  if (!copies.length) return 0;
  const added = await tx.participationRecord.createMany({
    data: copies.map(({ data, sourceKey, ...copy }) => ({
      ...copy,
      sourceKey: `${sourceKey}@${activity.sourceKey}`,
      personId: activity.personId,
      activityId: activity.id,
      dataJson: data,
    })),
    // A copy that exists is never altered.
    skipDuplicates: true,
  });
  return added.count;
}

type Period = { from: Date; to: Date; reviewedAt?: Date | null };

const asObject = (value: unknown) => (value || {}) as Record<string, unknown>;

/** Only what they told us about their health, and whether Shruti entered it for them. */
function toDeclaration(snapshot: unknown) {
  const {
    declarationStatus,
    conditions,
    details,
    additionalNotes,
    lastConfirmedAt,
    updateContext,
  } = asObject(snapshot);
  return {
    declarationStatus,
    conditions,
    details,
    additionalNotes,
    lastConfirmedAt,
    ...(asObject(updateContext).actor === "admin" ? { enteredBy: "Shruti" } : {}),
  };
}

/**
 * The answers that applied to one activity: those Shruti reviewed, those in place when it started,
 * and any change made before it ended. Earlier and later answers are left out.
 */
async function collectDeclarations(tx: Tx, userId: string, period: Period): Promise<Copy[]> {
  const profile = await tx.healthProfile.findUnique({
    where: { userId },
    include: {
      selections: { orderBy: { conditionKey: "asc" } },
      revisions: { where: { createdAt: { lte: period.to } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!profile) return [];
  const { revisions } = profile;
  if (!revisions.length) {
    // Saved before changes were kept, so there is only the newest version.
    if (profile.lastUpdatedAt > period.to) return [];
    const declaration = {
      declarationStatus: profile.declarationStatus,
      additionalNotes: profile.additionalNotes,
      conditions: profile.selections.map(({ conditionKey, detail }) => ({ conditionKey, detail })),
      lastConfirmedAt: profile.lastConfirmedAt,
    };
    return [
      {
        type: "health_declaration",
        sourceKey: `health-profile:${profile.id}`,
        occurredAt: profile.lastUpdatedAt,
        data: toJson({ declaration }),
      },
    ];
  }
  const newestBy = (date: Date) => revisions.findLast(({ createdAt }) => createdAt <= date);
  const wanted = new Set([
    ...(period.reviewedAt ? [newestBy(period.reviewedAt)] : []),
    newestBy(period.from),
    ...revisions.filter(({ createdAt }) => createdAt > period.from),
  ]);
  return revisions
    .filter((revision) => wanted.has(revision))
    .map((revision) => ({
      type: "health_declaration",
      sourceKey: `health-revision:${revision.id}`,
      occurredAt: revision.createdAt,
      data: toJson({ declaration: toDeclaration(revision.snapshotJson) }),
    }));
}

const EVENT_AGREEMENTS = ["terms", "health_waiver", "health_data"] as const;
const COACHING_AGREEMENTS = [...EVENT_AGREEMENTS, "coaching_agreement"] as const;

/** The version of each agreement in place when the activity started, and any accepted during it. */
async function collectAcceptances(
  tx: Tx,
  userId: string,
  types: readonly (typeof COACHING_AGREEMENTS)[number][],
  period: Period
): Promise<Copy[]> {
  const events = await tx.acceptanceEvent.findMany({
    where: { userId, type: { in: [...types] }, acceptedAt: { lte: period.to } },
    orderBy: { acceptedAt: "asc" },
  });
  const inPlace = types.map((type) =>
    events.findLast((event) => event.type === type && event.acceptedAt <= period.from)
  );
  return events
    .filter((event) => event.acceptedAt > period.from || inPlace.includes(event))
    .map((event) => ({
      type: "acceptance",
      sourceKey: `acceptance:${event.id}`,
      occurredAt: event.acceptedAt,
      data: toJson({
        agreement: event.type,
        version: event.version,
        policyVersionId: event.policyVersionId,
        acceptedOn: event.acceptanceSurface,
      }),
    }));
}

/** Who decided, in words, because the account behind an ID may not last as long as the record. */
async function findReviewerName(tx: Tx, reviewerId: string | null) {
  if (!reviewerId) return null;
  const user = await tx.user.findUnique({
    where: { id: reviewerId },
    select: { firstName: true, lastName: true, email: true },
  });
  return user ? [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email : null;
}

const attendeeInclude = {
  booking: {
    include: {
      guestAcceptanceEvents: true,
      giftPurchase: { select: { id: true, guestAcceptanceEvents: true } },
      liveAttendance: { select: { userId: true, joinedAt: true, leftAt: true } },
      retreatDate: {
        select: {
          id: true,
          retreatTitleSnapshot: true,
          retreatLocationSnapshot: true,
          eventKind: true,
          startsAt: true,
          endsAt: true,
        },
      },
    },
  },
} satisfies Prisma.RetreatAttendeeInclude;

type Attendee = Prisma.RetreatAttendeeGetPayload<{ include: typeof attendeeInclude }>;

/** Older activities aren't copied, or a record deleted after its 3 years would come straight back. */
const tooOldToCopy = (now: Date) => addMonths(now, -12 * RETENTION.participationYears);

/** Places on events with exercise that have started, unless cancelled beforehand. */
function startedEventPlaces(now: Date) {
  return {
    retreatDate: {
      startsAt: { lte: now },
      endsAt: { gt: tooOldToCopy(now) },
      // The same rule as needsExerciseChecks: only an educational workshop can be without exercise.
      NOT: { educationalFeatures: true, requiresOfferingClearance: false },
    },
    // Whether a cancelled booking was cancelled before the event started is checked afterwards.
    OR: [
      { bookingStatus: { in: [...HELD_PLACE] } },
      { bookingStatus: { in: [...CANCELLED] }, cancelledAt: { not: null } },
    ],
  } satisfies Prisma.RetreatBookingWhereInput;
}

async function copyEventPlace(tx: Tx, attendee: Attendee) {
  const { booking } = attendee;
  const event = booking.retreatDate;
  const { person, added } = await resolvePerson(tx, {
    userId: attendee.userId,
    email: attendee.email,
    firstName: attendee.firstName,
    lastName: attendee.lastName,
    phone: attendee.phone || (attendee.isPrimary ? booking.phone : null) || null,
    dob: null,
  });

  const attendance = booking.liveAttendance
    .filter((visit) => attendee.userId && visit.userId === attendee.userId)
    .map(({ joinedAt, leftAt }) => ({ joinedAt, leftAt }));
  const sourceKey = `event-place:${attendee.id}`;
  const existing = await tx.participationRecord.findUnique({ where: { sourceKey } });
  let records = 0;
  let activity: ActivityRow;
  if (existing) {
    // Only the end date and who joined the live room can still change. The rest stays as copied.
    activity = await tx.participationRecord.update({
      where: { sourceKey },
      data: {
        personId: person.id,
        endsAt: event.endsAt,
        dataJson: toJson({
          ...(existing.dataJson as Prisma.JsonObject),
          ...(attendance.length ? { attendance } : {}),
          ...(booking.cancelledAt ? { cancelledAfterStartAt: booking.cancelledAt } : {}),
        }),
      },
    });
  } else {
    activity = await tx.participationRecord.create({
      data: {
        personId: person.id,
        type: "activity",
        sourceKey,
        occurredAt: event.startsAt,
        endsAt: event.endsAt,
        dataJson: toJson({
          kind: event.eventKind,
          title: event.retreatTitleSnapshot,
          location: event.retreatLocationSnapshot,
          bookingId: booking.id,
          bookedAt: booking.bookedAt,
          bookedBySomeoneElse: !attendee.isPurchaser,
          name: `${attendee.firstName} ${attendee.lastName}`.trim(),
          email: normaliseEmail(attendee.email),
          ...(attendance.length ? { attendance } : {}),
          ...(booking.cancelledAt ? { cancelledAfterStartAt: booking.cancelledAt } : {}),
        }),
      },
    });
    records += 1;
  }

  const copies: Copy[] = [];
  const answers = {
    medicalConditions: attendee.isPrimary ? booking.medicalConditions : null,
    mobilityNeeds: attendee.mobilityNeeds || (attendee.isPrimary ? booking.mobilityNeeds : null),
  };
  if (answers.medicalConditions || answers.mobilityNeeds) {
    copies.push({
      type: "booking_health",
      sourceKey: `booking-health:${attendee.id}:${versionOf(answers)}`,
      occurredAt: event.startsAt,
      data: toJson({ event: event.retreatTitleSnapshot, ...answers }),
    });
  }
  const guestAcceptances = [
    ...booking.guestAcceptanceEvents,
    ...(booking.giftPurchase?.guestAcceptanceEvents || []),
  ].filter(({ type }) => (EVENT_AGREEMENTS as readonly string[]).includes(type));
  for (const acceptance of guestAcceptances) {
    copies.push({
      type: "acceptance",
      sourceKey: `guest-acceptance:${acceptance.id}:${attendee.id}`,
      occurredAt: acceptance.acceptedAt,
      data: toJson({
        agreement: acceptance.type,
        version: acceptance.version,
        policyVersionId: acceptance.policyVersionId,
        acceptedOn: acceptance.acceptanceSurface,
        acceptedBy:
          normaliseEmail(acceptance.purchaserEmail) === normaliseEmail(attendee.email)
            ? "this person"
            : "the person who paid",
      }),
    });
  }
  if (attendee.userId) {
    const clearance = await tx.offeringClearance.findUnique({
      where: { userId_offeringKey: { userId: attendee.userId, offeringKey: `event:${event.id}` } },
    });
    if (clearance) {
      const decision = {
        status: clearance.status,
        considerations: clearance.considerations,
        confirmedAt: clearance.confirmedAt,
        reviewedAt: clearance.reviewedAt,
        reviewedBy: await findReviewerName(tx, clearance.reviewerId),
      };
      copies.push({
        type: "exercise_clearance",
        sourceKey: `clearance:${clearance.id}:${versionOf(decision)}`,
        occurredAt: clearance.reviewedAt || clearance.confirmedAt || clearance.createdAt,
        data: toJson({ event: event.retreatTitleSnapshot, ...decision }),
      });
    }
    const period = {
      from: event.startsAt,
      to: event.endsAt,
      reviewedAt: clearance?.reviewedAt,
    };
    copies.push(
      ...(await collectDeclarations(tx, attendee.userId, period)),
      ...(await collectAcceptances(tx, attendee.userId, EVENT_AGREEMENTS, period))
    );
  }
  records += await addCopies(tx, activity, copies);
  return { added, records, needsReview: added && person.needsReview };
}

const coachingInclude = {
  user: {
    select: { id: true, email: true, firstName: true, lastName: true, dob: true, deletedAt: true },
  },
} satisfies Prisma.CoachingClientProfileInclude;

type CoachingClient = Prisma.CoachingClientProfileGetPayload<{ include: typeof coachingInclude }>;

async function copyCoaching(tx: Tx, client: CoachingClient, now: Date) {
  const { person, added } = await resolvePerson(tx, {
    userId: client.userId,
    email: client.user.email,
    firstName: client.user.firstName,
    lastName: client.user.lastName,
    phone: null,
    dob: client.user.dob,
  });
  const startedAt = client.startDate || client.createdAt;
  const endsAt = client.status === "completed" ? client.completedAt || client.updatedAt : null;
  const sourceKey = `coaching:${client.id}`;
  const existing = await tx.participationRecord.findUnique({ where: { sourceKey } });
  let records = 0;
  let activity: ActivityRow;
  if (existing) {
    activity = await tx.participationRecord.update({
      where: { sourceKey },
      data: { personId: person.id, endsAt },
    });
  } else {
    activity = await tx.participationRecord.create({
      data: {
        personId: person.id,
        type: "activity",
        sourceKey,
        occurredAt: startedAt,
        endsAt,
        dataJson: toJson({
          kind: "coaching",
          tier: client.tier,
          name: toNameKey(client.user.firstName, client.user.lastName)
            ? `${client.user.firstName || ""} ${client.user.lastName || ""}`.trim()
            : null,
          email: normaliseEmail(client.user.email),
        }),
      },
    });
    records += 1;
  }
  const state = {
    tier: client.tier,
    status: client.status,
    startDate: client.startDate,
    pausedAt: client.pausedAt,
    completedAt: client.completedAt,
  };
  const period = { from: startedAt, to: endsAt || now };
  records += await addCopies(tx, activity, [
    {
      type: "coaching_change",
      sourceKey: `coaching-change:${client.id}:${versionOf(state)}`,
      occurredAt: client.completedAt || client.pausedAt || startedAt,
      data: toJson(state),
    },
    ...(await collectDeclarations(tx, client.userId, period)),
    ...(await collectAcceptances(tx, client.userId, COACHING_AGREEMENTS, period)),
  ]);
  return { added, records, needsReview: added && person.needsReview };
}

class ReportOnly extends Error {}

/**
 * Copies what's needed for a claim, for everyone who took part in exercise. Safe to run again: it
 * adds only what's missing. In-person events wait a week, so Shruti can say who didn't come. With `reportOnly`, it counts what it would add and saves nothing.
 */
export async function captureParticipation(
  options: {
    now?: Date;
    reportOnly?: boolean;
    /** Only this person's own places and coaching. */
    only?: { userId: string; email: string };
  } = {}
) {
  const now = options.now || new Date();
  const { only } = options;
  const isThem = only && {
    OR: [
      { userId: only.userId },
      { userId: null, email: { equals: only.email, mode: "insensitive" as const } },
    ],
  };
  const counts: Counts = {
    activities: 0,
    peopleAdded: 0,
    recordsAdded: 0,
    needsReview: 0,
    guestsWithoutDetails: 0,
    failed: 0,
  };

  const bookings = (
    await db.retreatBooking.findMany({
      where: { ...startedEventPlaces(now), ...(isThem ? { attendees: { some: isThem } } : {}) },
      select: {
        id: true,
        attendeeCount: true,
        bookingStatus: true,
        cancelledAt: true,
        retreatDate: {
          select: {
            startsAt: true,
            endsAt: true,
            eventKind: true,
            liveAttendance: { select: { userId: true } },
          },
        },
        attendees: {
          where: { NOT: { email: { endsWith: REDACTED_EMAIL } }, ...isThem },
          select: { id: true, status: true, userId: true, didNotAttendAt: true },
        },
        _count: { select: { attendees: true } },
      },
      orderBy: { bookedAt: "asc" },
    })
  ).filter(
    (booking) =>
      !(CANCELLED as readonly string[]).includes(booking.bookingStatus) ||
      (booking.cancelledAt && booking.cancelledAt > booking.retreatDate.startsAt)
  );
  const attendeeIds = bookings.flatMap((booking) => {
    const event = booking.retreatDate;
    // Someone whose information is about to be deleted can't wait.
    const isReady =
      only || knowsWhoJoined(event) || event.endsAt.getTime() <= now.getTime() - ATTENDANCE_WAIT_MS;
    if (!isReady) return [];
    counts.guestsWithoutDetails += Math.max(0, booking.attendeeCount - booking._count.attendees);
    const wholeBookingCancelled = (CANCELLED as readonly string[]).includes(booking.bookingStatus);
    return booking.attendees
      .filter((guest) =>
        tookPart(event, wholeBookingCancelled ? { ...guest, status: "claimed" } : guest)
      )
      .map(({ id }) => id);
  });
  const clients = await db.coachingClientProfile.findMany({
    where: {
      user: { deletedAt: null },
      ...(only ? { userId: only.userId } : {}),
      OR: [
        { startDate: { lte: now } },
        { startDate: null, status: { in: ["active", "paused", "completed"] } },
      ],
      NOT: {
        status: "completed",
        OR: [
          { completedAt: { lte: tooOldToCopy(now) } },
          { completedAt: null, updatedAt: { lte: tooOldToCopy(now) } },
        ],
      },
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });

  const work: Array<
    (tx: Tx) => Promise<{ added: boolean; records: number; needsReview: boolean }>
  > = [
    ...attendeeIds.map((id) => async (tx: Tx) => {
      const attendee = await tx.retreatAttendee.findUniqueOrThrow({
        where: { id },
        include: attendeeInclude,
      });
      return copyEventPlace(tx, attendee);
    }),
    ...clients.map(({ id }) => async (tx: Tx) => {
      const client = await tx.coachingClientProfile.findUniqueOrThrow({
        where: { id },
        include: coachingInclude,
      });
      return copyCoaching(tx, client, now);
    }),
  ];
  counts.activities = work.length;

  const add = (result: Awaited<ReturnType<(typeof work)[number]>>) => {
    counts.peopleAdded += result.added ? 1 : 0;
    counts.recordsAdded += result.records;
    counts.needsReview += result.needsReview ? 1 : 0;
  };

  if (options.reportOnly) {
    await db
      .$transaction(
        async (tx) => {
          for (const copy of work) add(await copy(tx));
          throw new ReportOnly();
        },
        { timeout: 60_000, maxWait: 10_000 }
      )
      .catch((error) => {
        if (!(error instanceof ReportOnly)) throw error;
      });
    return { reportOnly: true, ...counts };
  }

  // Copied early, because their account was being deleted, before Shruti said they hadn't come.
  const missed = await db.retreatAttendee.findMany({
    where: {
      didNotAttendAt: { not: null },
      booking: {
        retreatDate: {
          endsAt: { gt: tooOldToCopy(now), lte: new Date(now.getTime() - ATTENDANCE_WAIT_MS) },
        },
      },
    },
    select: { id: true },
  });
  if (!only)
    await db.participationRecord.deleteMany({
      where: { sourceKey: { in: missed.map(({ id }) => `event-place:${id}`) } },
    });

  for (const copy of work) {
    try {
      add(await db.$transaction(copy, { timeout: 20_000, maxWait: 10_000 }));
    } catch (error) {
      // One person's problem must not stop the rest. The job fails at the end, so it's noticed.
      counts.failed += 1;
      console.error("[privacy] could not copy a participation record", error);
    }
  }
  if (counts.failed) {
    throw new Error(`Participation records: ${counts.failed} of ${counts.activities} not copied`);
  }
  return { reportOnly: false, ...counts };
}
