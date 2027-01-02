import "server-only";

import { Prisma } from "@prisma/client";
import { isStaffAdminRole } from "@/lib/authz/roles";
import { db } from "@/lib/db";
import { addMonths, getActivity, getLastParticipation } from "@/lib/privacy/activity";
import { pruneDeletionList } from "@/lib/privacy/deletion-list";
import {
  areDeletionRulesOn,
  assertDeletionRulesReady,
  deleteHealthInformation,
  deleteRetainedRecords,
  eraseAccount,
  EraseStopped,
  redactEmailRecords,
} from "@/lib/privacy/erase";
import { findAccountHold, getHeldPeople } from "@/lib/privacy/holds";
import { INACTIVITY_TEMPLATE, sendInactivityWarning } from "@/lib/privacy/inactivity-email";
import { captureParticipation } from "@/lib/privacy/participation";
import { RETENTION } from "@/lib/privacy/periods";
import { saveAnonymousTotals } from "@/lib/privacy/totals";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Leaves time for the other daily jobs. Anything left is done the next day. */
const TIME_LIMIT_MS = 120_000;
const DELETED_PAYER = "deleted-payment-record@redacted.invalid";

type Person = { userId?: string | null; email?: string | null };
/** One thing that is due. Checks again before it acts, and returns false if it's no longer due. */
type Action = () => Promise<boolean>;

const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);
const latest = (dates: Array<Date | null | undefined>) =>
  new Date(Math.max(...dates.map((date) => date?.getTime() || 0)));

/** Asked again before each deletion, in case a hold was added while this was running. */
async function isAnyoneHeld(people: Person[], now: Date) {
  const held = await getHeldPeople(now);
  return people.some((person) => held.includes(person));
}

export type InactiveUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  activeUntil: Date;
};

/** People who haven't been active for at least as long as the shortest rule. Never staff. */
export async function findInactiveUsers(now: Date): Promise<InactiveUser[]> {
  const cutoff = addMonths(now, -RETENTION.healthMonths);
  const held = await getHeldPeople(now);
  const users = await db.user.findMany({
    where: {
      deletedAt: null,
      lastActiveAt: { lte: cutoff },
      instructorProfileEntryId: null,
      retreatInstructorAssignments: { none: {} },
    },
    select: { id: true, email: true, firstName: true, lastName: true, role: true },
    orderBy: { lastActiveAt: "asc" },
  });
  const inactive: InactiveUser[] = [];
  for (const { role, ...user } of users) {
    if (isStaffAdminRole(role) || held.includes({ userId: user.id, email: user.email })) continue;
    const { current, activeUntil } = await getActivity(user.id, now);
    if (!current.length && activeUntil <= cutoff) inactive.push({ ...user, activeUntil });
  }
  return inactive;
}

async function findHealthInformation(now: Date, inactive: InactiveUser[]): Promise<Action[]> {
  const withHealth = await db.user.findMany({
    where: {
      id: { in: inactive.map(({ id }) => id) },
      OR: [
        { healthProfile: { isNot: null } },
        { offeringClearances: { some: {} } },
        { contactSubmissions: { some: { conditions: { not: null } } } },
      ],
    },
    select: { id: true },
  });
  return withHealth.map(
    ({ id }) =>
      () =>
        db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
          const { activeUntil } = await getActivity(id, now, tx);
          if (addMonths(activeUntil, RETENTION.healthMonths) > now) return false;
          if (await findAccountHold(id, now, tx)) return false;
          await deleteHealthInformation(tx, id);
          return true;
        })
  );
}

const accountDueOn = (user: InactiveUser) => addMonths(user.activeUntil, RETENTION.accountMonths);

/** Someone who has been active again starts from the beginning. */
async function forgetOutdatedNotices(now: Date, inactive: InactiveUser[]) {
  const since = new Map(inactive.map((user) => [user.id, user.activeUntil.getTime()]));
  const notices = await db.inactivityNotice.findMany({
    select: { userId: true, inactiveSince: true },
  });
  const held = await getHeldPeople(now);
  const outdated = notices.filter(
    ({ userId, inactiveSince }) =>
      held.includes({ userId }) || since.get(userId) !== inactiveSince.getTime()
  );
  await db.inactivityNotice.deleteMany({
    where: { userId: { in: outdated.map(({ userId }) => userId) } },
  });
}

async function findWarnings(now: Date, inactive: InactiveUser[]): Promise<Action[]> {
  const due = inactive.filter(
    (user) => addDays(accountDueOn(user), -RETENTION.firstWarningDays) <= now
  );
  const notices = new Map(
    (
      await db.inactivityNotice.findMany({ where: { userId: { in: due.map(({ id }) => id) } } })
    ).map((notice) => [notice.userId, notice])
  );
  const actions: Action[] = [];
  for (const user of due) {
    const found = notices.get(user.id);
    const notice =
      found?.inactiveSince.getTime() === user.activeUntil.getTime() ? found : undefined;
    const final = Boolean(notice?.firstSentAt);
    if (notice?.finalSentAt) continue;
    if (notice?.problem === "bounced") continue;
    if (final && notice?.deleteOn && addDays(notice.deleteOn, -RETENTION.finalWarningDays) > now)
      continue;
    actions.push(async () => {
      const activity = await getActivity(user.id, now);
      if (activity.activeUntil.getTime() !== user.activeUntil.getTime()) return false;
      if (await findAccountHold(user.id, now)) return false;
      // A late warning moves the date, so nobody gets less notice.
      const deleteOn = latest([
        notice?.deleteOn || accountDueOn(user),
        addDays(now, final ? RETENTION.finalWarningDays : RETENTION.firstWarningDays),
      ]);
      const last = await getLastParticipation({ userId: user.id, email: user.email });
      const since = { inactiveSince: user.activeUntil };
      const save = (data: Prisma.InactivityNoticeUpdateInput) =>
        db.inactivityNotice.upsert({
          where: { userId: user.id },
          create: { ...since, ...(data as object), userId: user.id },
          update: { ...since, ...data },
        });
      try {
        await sendInactivityWarning({
          user,
          deleteOn,
          recordKeptUntil:
            last instanceof Date ? addMonths(last, 12 * RETENTION.participationYears) : null,
          final,
        });
      } catch (error) {
        console.error("[privacy] an inactivity warning couldn't be sent", error);
        await save({ problem: "not sent" });
        throw error;
      }
      await save({ deleteOn, problem: null, [final ? "finalSentAt" : "firstSentAt"]: now });
      return true;
    });
  }
  return actions;
}

/** Warnings that came back mean the person never saw them, so Shruti decides what to do. */
async function noteBouncedWarnings() {
  const notices = await db.inactivityNotice.findMany({
    where: { firstSentAt: { not: null }, problem: null },
    select: { userId: true, createdAt: true },
  });
  for (const { userId, createdAt } of notices) {
    const bounced = await db.emailEvent.count({
      where: {
        type: { startsWith: "bounce", mode: "insensitive" },
        delivery: { userId, templateKey: INACTIVITY_TEMPLATE, createdAt: { gte: createdAt } },
      },
    });
    if (bounced)
      await db.inactivityNotice.update({ where: { userId }, data: { problem: "bounced" } });
  }
}

/** In a report nobody has been warned yet, so it lists everyone who has been inactive long enough. */
async function findAccounts(
  now: Date,
  inactive: InactiveUser[],
  reportOnly: boolean
): Promise<Action[]> {
  const due = inactive.filter((user) => accountDueOn(user) <= now);
  const warned = await db.inactivityNotice.findMany({
    where: {
      userId: { in: due.map(({ id }) => id) },
      firstSentAt: { lte: addDays(now, -RETENTION.firstWarningDays) },
      finalSentAt: { lte: addDays(now, -RETENTION.finalWarningDays) },
      deleteOn: { lte: now },
      problem: null,
    },
    select: { userId: true },
  });
  const ready = new Set(warned.map(({ userId }) => userId));
  return due
    .filter(({ id }) => reportOnly || ready.has(id))
    .map(({ id }) => async () => {
      try {
        await eraseAccount(id, { reason: "inactivity", now });
        return true;
      } catch (error) {
        if (error instanceof EraseStopped) return false;
        throw error;
      }
    });
}

/** Parts of accounts deleted before the newer rules, which were kept for 6 months. */
async function findOldDeletedAccounts(now: Date): Promise<Action[]> {
  const users = await db.user.findMany({
    where: {
      deletedAt: { lte: addMonths(now, -RETENTION.deletedAccountMonths) },
      OR: [
        { healthProfile: { isNot: null } },
        { acceptanceEvents: { some: {} } },
        { offeringClearances: { some: {} } },
        { acceptedTermsVersion: { not: null } },
      ],
    },
    select: { id: true, email: true },
  });
  return users.map(({ id, email }) => async () => {
    if (await isAnyoneHeld([{ userId: id, email }], now)) return false;
    await db.$transaction((tx) => deleteRetainedRecords(tx, id));
    return true;
  });
}

async function findParticipation(now: Date): Promise<Action[]> {
  const people = await db.participationPerson.findMany({
    select: {
      id: true,
      joinedToId: true,
      userId: true,
      email: true,
      needsReview: true,
      records: { where: { type: "activity" }, select: { endsAt: true } },
    },
  });
  // Records that Shruti confirmed are one person are kept and deleted together.
  const groups = new Map<string, typeof people>();
  for (const person of people) {
    const main = person.joinedToId || person.id;
    groups.set(main, [...(groups.get(main) || []), person]);
  }
  const cutoff = addMonths(now, -12 * RETENTION.participationYears);
  return [...groups.values()]
    .filter((group) => {
      const ends = group.flatMap(({ records }) => records.map(({ endsAt }) => endsAt));
      // Someone who might be the same person could have taken part more recently.
      return (
        !group.some(({ needsReview }) => needsReview) &&
        ends.length > 0 &&
        ends.every((end) => end && end <= cutoff)
      );
    })
    .map((group) => async () => {
      if (await isAnyoneHeld(group, now)) return false;
      const ids = group.map(({ id }) => id);
      return db.$transaction(async (tx) => {
        const newer = await tx.participationRecord.count({
          where: {
            personId: { in: ids },
            type: "activity",
            OR: [{ endsAt: null }, { endsAt: { gt: cutoff } }],
          },
        });
        const unsure = await tx.participationPerson.count({
          where: {
            OR: [
              { id: { in: ids }, needsReview: true },
              { joinedToId: { in: ids }, id: { notIn: ids } },
            ],
          },
        });
        if (newer || unsure) return false;
        await tx.participationPerson.deleteMany({ where: { id: { in: ids } } });
        return true;
      });
    });
}

const bookingPeople = {
  purchaserUserId: true,
  purchaserEmail: true,
  attendeeUserId: true,
  attendeeEmail: true,
  guestTwoEmail: true,
  attendees: { select: { userId: true, email: true } },
} satisfies Prisma.RetreatBookingSelect;

const listPeople = (
  booking: Prisma.RetreatBookingGetPayload<{ select: typeof bookingPeople }>
): Person[] => [
  { userId: booking.purchaserUserId, email: booking.purchaserEmail },
  { userId: booking.attendeeUserId, email: booking.attendeeEmail },
  { email: booking.guestTwoEmail },
  ...booking.attendees,
];

const NO_BOOKING_DETAILS = {
  phone: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  dietaryRequirements: null,
  medicalConditions: null,
  mobilityNeeds: null,
  guestTwoDietaryRequirements: null,
};
const NO_GUEST_DETAILS = {
  phone: null,
  emergencyContactName: null,
  emergencyContactPhone: null,
  dietaryRequirements: null,
  mobilityNeeds: null,
  practicalConfirmedAt: null,
};

/** True for a row that still holds at least one of these. */
const holdsAny = (empty: Record<string, string | null>) =>
  Object.entries(empty).map(([field, value]) => ({ [field]: { not: value } }));

async function findEventDetails(now: Date): Promise<Action[]> {
  const bookings = await db.retreatBooking.findMany({
    where: {
      retreatDate: { endsAt: { lte: addMonths(now, -RETENTION.eventPracticalMonths) } },
      OR: [
        ...holdsAny(NO_BOOKING_DETAILS),
        { attendees: { some: { OR: holdsAny(NO_GUEST_DETAILS) } } },
      ],
    },
    select: { id: true, ...bookingPeople },
  });
  return bookings.map((booking) => async () => {
    if (await isAnyoneHeld(listPeople(booking), now)) return false;
    await db.$transaction([
      db.retreatBooking.update({ where: { id: booking.id }, data: NO_BOOKING_DETAILS }),
      db.retreatAttendee.updateMany({
        where: { bookingId: booking.id },
        data: NO_GUEST_DETAILS,
      }),
    ]);
    return true;
  });
}

async function findDeclinedEnquiries(now: Date): Promise<Action[]> {
  const due = {
    status: { in: ["declined", "withdrawn"] },
    updatedAt: { lte: addMonths(now, -RETENTION.declinedEnquiryMonths) },
    OR: [
      { answersJson: { not: {} } },
      { adminNotes: { not: null } },
      { decisionReason: { not: null } },
      { consultationNotes: { not: null } },
    ],
  } satisfies Prisma.CoachingApplicationWhereInput;
  const enquiries = await db.coachingApplication.findMany({
    where: due,
    select: { id: true, userId: true, applicantEmail: true },
  });
  return enquiries.map(({ id, userId, applicantEmail }) => async () => {
    if (await isAnyoneHeld([{ userId, email: applicantEmail }], now)) return false;
    const cleared = await db.coachingApplication.updateMany({
      where: { id, ...due },
      data: { answersJson: {}, adminNotes: null, decisionReason: null, consultationNotes: null },
    });
    return cleared.count > 0;
  });
}

/** All of someone's messages go together, 12 months after the last one. */
async function findContactMessages(now: Date): Promise<Action[]> {
  const cutoff = addMonths(now, -RETENTION.contactMonths);
  const messages = await db.contactSubmission.findMany({
    select: { id: true, userId: true, email: true, createdAt: true },
  });
  const byEmail = new Map<string, typeof messages>();
  for (const message of messages) {
    const email = message.email.trim().toLowerCase();
    byEmail.set(email, [...(byEmail.get(email) || []), message]);
  }
  return [...byEmail.values()]
    .filter((group) => group.every(({ createdAt }) => createdAt <= cutoff))
    .map((group) => async () => {
      if (await isAnyoneHeld(group, now)) return false;
      await db.contactSubmission.deleteMany({ where: { id: { in: group.map(({ id }) => id) } } });
      return true;
    });
}

async function findEmailRecords(now: Date): Promise<Action[]> {
  const cutoff = addMonths(now, -RETENTION.emailRecordMonths);
  const held = await getHeldPeople(now);
  // Newsletters keep an empty row, because their totals are counted from these.
  const deliveries = await db.emailDelivery.findMany({
    where: { createdAt: { lte: cutoff }, NOT: { toEmail: { endsWith: "@redacted.invalid" } } },
    select: { id: true, userId: true, toEmail: true, campaignId: true },
  });
  const events = await db.emailEvent.findMany({
    where: { createdAt: { lte: cutoff }, NOT: { email: { endsWith: "@redacted.invalid" } } },
    select: { id: true, userId: true, email: true, campaignId: true },
  });
  const actions: Action[] = [];
  const add = (rows: Array<{ id: string }>, act: (id: string) => Promise<unknown>) => {
    for (const { id } of rows)
      actions.push(async () => {
        await act(id);
        return true;
      });
  };
  const freeDeliveries = deliveries.filter(
    ({ userId, toEmail }) => !held.includes({ userId, email: toEmail })
  );
  const freeEvents = events.filter((event) => !held.includes(event));
  add(
    freeDeliveries.filter(({ campaignId }) => campaignId),
    (id) =>
      db.$transaction(async (tx) => {
        await redactEmailRecords(tx, [id], now);
        await tx.emailDelivery.update({
          where: { id },
          data: { toEmail: "deleted@redacted.invalid", userId: null },
        });
      })
  );
  add(
    freeDeliveries.filter(({ campaignId }) => !campaignId),
    (id) => db.emailDelivery.deleteMany({ where: { id } })
  );
  add(
    freeEvents.filter(({ campaignId }) => campaignId),
    (id) => db.$executeRaw`
      UPDATE "EmailEvent"
      SET "email" = 'deleted@redacted.invalid', "userId" = NULL,
          "providerEventId" = 'deleted:' || "id",
          "metadataJson" = jsonb_build_object('url', "metadataJson"->'url')
      WHERE "id" = ${id}`
  );
  add(
    freeEvents.filter(({ campaignId }) => !campaignId),
    (id) => db.emailEvent.deleteMany({ where: { id } })
  );
  return actions;
}

async function findDownloads(now: Date): Promise<Action[]> {
  const requests = await db.privacyRequest.findMany({
    where: {
      type: "export",
      createdAt: { lte: addDays(now, -RETENTION.dataDownloadDays) },
      summaryJson: { not: Prisma.DbNull },
    },
    select: { id: true, userId: true, user: { select: { email: true } } },
  });
  return requests.map(({ id, userId, user }) => async () => {
    if (await isAnyoneHeld([{ userId, email: user.email }], now)) return false;
    await db.privacyRequest.update({ where: { id }, data: { summaryJson: Prisma.DbNull } });
    return true;
  });
}

async function findWorkshopQuestions(now: Date): Promise<Action[]> {
  const questions = await db.workshopQuestion.findMany({
    where: {
      retreatDate: { endsAt: { lte: addMonths(now, -RETENTION.workshopQuestionMonths) } },
    },
    select: { id: true, askerUserId: true, asker: { select: { email: true } } },
  });
  return questions.map(({ id, askerUserId, asker }) => async () => {
    if (await isAnyoneHeld([{ userId: askerUserId, email: asker.email }], now)) return false;
    return (await db.workshopQuestion.deleteMany({ where: { id } })).count > 0;
  });
}

/** After leaving the newsletter, only the address is needed, so they aren't emailed again. */
async function findFormerSubscribers(now: Date): Promise<Action[]> {
  const subscribers = await db.newsletterSubscriber.findMany({
    where: {
      status: "unsubscribed",
      unsubscribedAt: { lte: addDays(now, -1) },
      OR: [{ firstName: { not: null } }, { verificationTokenHash: { not: null } }],
    },
    select: { id: true, userId: true, email: true },
  });
  return subscribers.map(({ id, ...person }) => async () => {
    if (await isAnyoneHeld([person], now)) return false;
    const { count } = await db.newsletterSubscriber.updateMany({
      where: { id, status: "unsubscribed" },
      data: { firstName: null, verificationTokenHash: null, verificationTokenExpiresAt: null },
    });
    return count > 0;
  });
}

/** Payment records, 3 years after the payment or their last activity, whichever is later. */
async function findPayments(now: Date): Promise<Action[]> {
  const cutoff = addMonths(now, -12 * RETENTION.paymentYears);
  const actions: Action[] = [];
  const addIfDue = async (people: Person[], act: () => Promise<unknown>) => {
    const isDue = async () => {
      for (const person of people) {
        const last = await getLastParticipation(person);
        if (last === "current" || (last && last > cutoff)) return false;
      }
      return !(await isAnyoneHeld(people, now));
    };
    if (!(await isDue())) return;
    actions.push(async () => {
      if (!(await isDue())) return false;
      await act();
      return true;
    });
  };

  const bookings = await db.retreatBooking.findMany({
    where: {
      purchaserEmail: { not: DELETED_PAYER },
      bookedAt: { lte: cutoff },
      retreatDate: { endsAt: { lte: cutoff } },
      AND: [
        { OR: [{ depositPaidAt: null }, { depositPaidAt: { lte: cutoff } }] },
        { OR: [{ balancePaidAt: null }, { balancePaidAt: { lte: cutoff } }] },
      ],
      refunds: { none: { OR: [{ completedAt: null }, { completedAt: { gt: cutoff } }] } },
    },
    select: { id: true, ...bookingPeople },
  });
  for (const booking of bookings)
    await addIfDue(listPeople(booking), () =>
      db.$transaction(async (tx) => {
        const bookingId = booking.id;
        // The amounts stay without a name, so that past sales totals don't change.
        await tx.retreatBooking.update({
          where: { id: bookingId },
          data: {
            ...NO_BOOKING_DETAILS,
            purchaserUserId: null,
            attendeeUserId: null,
            purchaserFirstName: "Deleted",
            purchaserLastName: "User",
            purchaserEmail: DELETED_PAYER,
            attendeeFirstName: "Deleted",
            attendeeLastName: "User",
            attendeeEmail: DELETED_PAYER,
            guestTwoFirstName: null,
            guestTwoLastName: null,
            guestTwoEmail: null,
            stripeDepositSessionId: null,
            stripeBalanceSessionId: null,
            stripeDepositPaymentIntentId: null,
            stripeBalancePaymentIntentId: null,
            balancePaymentUrlToken: null,
            complianceSnapshotJson: Prisma.DbNull,
          },
        });
        await tx.retreatAttendee.updateMany({
          where: { bookingId },
          data: {
            ...NO_GUEST_DETAILS,
            userId: null,
            firstName: "Deleted",
            lastName: "User",
            displayName: "Deleted User",
            email: DELETED_PAYER,
            claimToken: null,
          },
        });
        await tx.guestAcceptanceEvent.deleteMany({ where: { retreatBookingId: bookingId } });
        await tx.retreatOnlineAccessEntitlement.deleteMany({ where: { bookingId } });
        await tx.retreatLiveAttendance.deleteMany({ where: { bookingId } });
        await tx.retreatBookingInstalment.updateMany({
          where: { bookingId },
          data: {
            stripeCheckoutSessionId: null,
            stripePaymentIntentId: null,
            publicPaymentToken: null,
          },
        });
        await tx.retreatRefund.updateMany({
          where: { bookingId },
          data: { stripeRefundIdsJson: Prisma.DbNull, failureReason: null },
        });
        await tx.retreatCancellationRequest.updateMany({
          where: { bookingId },
          data: {
            requestedByUserId: null,
            requestedByEmail: DELETED_PAYER,
            reason: null,
            adminDecisionReason: null,
          },
        });
      })
    );

  const gifts = await db.giftPurchase.findMany({
    where: {
      purchaserEmail: { not: DELETED_PAYER },
      createdAt: { lte: cutoff },
      // Still usable, however old it is.
      NOT: { status: "purchased", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      OR: [{ refundedAt: null }, { refundedAt: { lte: cutoff } }],
    },
    select: {
      id: true,
      purchaserUserId: true,
      purchaserEmail: true,
      redeemedByUserId: true,
      recipientEmail: true,
    },
  });
  for (const gift of gifts)
    await addIfDue(
      [
        { userId: gift.purchaserUserId, email: gift.purchaserEmail },
        { userId: gift.redeemedByUserId, email: gift.recipientEmail },
      ],
      () =>
        db.$transaction([
          db.giftPurchase.update({
            where: { id: gift.id },
            data: {
              purchaserUserId: null,
              redeemedByUserId: null,
              purchaserFirstName: "Deleted",
              purchaserLastName: "User",
              purchaserEmail: DELETED_PAYER,
              recipientFirstName: "Deleted",
              recipientLastName: "User",
              recipientEmail: DELETED_PAYER,
              recipientMessage: null,
              stripeCheckoutSessionId: null,
              stripePaymentIntentId: null,
              stripeRefundId: null,
            },
          }),
          db.guestAcceptanceEvent.deleteMany({ where: { giftPurchaseId: gift.id } }),
          db.giftCancellationRequest.updateMany({
            where: { giftPurchaseId: gift.id },
            data: {
              requestedByUserId: null,
              requestedByEmail: DELETED_PAYER,
              reason: null,
              adminDecisionReason: null,
            },
          }),
        ])
    );

  const events = await db.$queryRaw<
    Array<{ id: string; userId: string | null; email: string | null }>
  >`
    SELECT "id", "userId",
      COALESCE("payloadJson" #>> '{data,object,customer_details,email}',
               "payloadJson" #>> '{data,object,customer_email}',
               "payloadJson" #>> '{data,object,receipt_email}') AS "email"
    FROM "BillingEvent" WHERE "createdAt" <= ${cutoff} AND NOT "metricsPending"`;
  for (const { id, ...person } of events)
    await addIfDue([person], () => db.billingEvent.deleteMany({ where: { id } }));

  const disputes = await db.billingDisputeCase.findMany({
    where: { status: { not: "open" }, closedAt: { lte: cutoff } },
    select: { id: true, userId: true, purchaserEmail: true },
  });
  for (const { id, userId, purchaserEmail } of disputes)
    await addIfDue([{ userId, email: purchaserEmail }], () =>
      db.billingDisputeCase.deleteMany({ where: { id } })
    );

  const subscriptions = await db.coachingSubscriptionProjection.findMany({
    where: { endedAt: { lte: cutoff } },
    select: {
      id: true,
      coachingClientProfileId: true,
      coachingClientProfile: { select: { user: { select: { id: true, email: true } } } },
    },
  });
  for (const { id, coachingClientProfileId, coachingClientProfile } of subscriptions)
    await addIfDue(
      [{ userId: coachingClientProfile.user.id, email: coachingClientProfile.user.email }],
      () =>
        db.$transaction([
          db.coachingSubscriptionProjection.deleteMany({ where: { id } }),
          db.coachingClientProfile.update({
            where: { id: coachingClientProfileId },
            data: { stripeSubscriptionId: null },
          }),
        ])
    );

  const customers = await db.user.findMany({
    where: {
      deletedAt: { lte: cutoff },
      stripeCustomerId: { not: null },
      coachingProfile: { is: null },
    },
    select: { id: true, email: true },
  });
  const formerClients = await db.user.findMany({
    where: {
      deletedAt: { lte: cutoff },
      stripeCustomerId: { not: null },
      coachingProfile: { subscriptionProjection: { is: null } },
    },
    select: { id: true, email: true },
  });
  for (const { id, email } of [...customers, ...formerClients])
    await addIfDue([{ userId: id, email }], () =>
      db.user.update({ where: { id }, data: { stripeCustomerId: null } })
    );
  return actions;
}

/** Every rule, in the order it runs. The names appear in the report and the log. */
export const DELETION_RULES = [
  "warnings",
  "accounts",
  "health",
  "oldDeletedAccounts",
  "eventDetails",
  "participation",
  "payments",
  "declinedEnquiries",
  "contactMessages",
  "emailRecords",
  "dataDownloads",
  "workshopQuestions",
  "formerSubscribers",
] as const;
export type DeletionRule = (typeof DELETION_RULES)[number];

/** These would lose something for good if the copies and totals hadn't been saved first. */
const NEEDS_COPIES: readonly DeletionRule[] = [
  "warnings",
  "accounts",
  "health",
  "eventDetails",
  "participation",
  "payments",
];

/**
 * Deletes what has been kept for long enough. Unless it's turned on, it only counts what is due.
 * Each thing is checked again just before it goes, so stopping or running twice is safe.
 */
export async function runDeletionRules(
  options: { now?: Date; reportOnly?: boolean; timeLimitMs?: number } = {}
) {
  const now = options.now || new Date();
  const reportOnly = options.reportOnly ?? !areDeletionRulesOn();
  const stopAt = Date.now() + (options.timeLimitMs ?? TIME_LIMIT_MS);
  if (!reportOnly) assertDeletionRulesReady();

  const failed: string[] = [];
  let copied = true;
  if (!reportOnly) {
    try {
      await captureParticipation({ now });
      // The totals are counted from records that the rules below delete.
      await saveAnonymousTotals({ now });
    } catch (error) {
      console.error("[privacy] deletion is limited, because something couldn't be saved", error);
      failed.push("copies or totals");
      copied = false;
    }
  }

  const inactive = await findInactiveUsers(now);
  if (!reportOnly) {
    await forgetOutdatedNotices(now, inactive);
    await noteBouncedWarnings();
  }
  const find: Record<DeletionRule, () => Promise<Action[]>> = {
    warnings: () => findWarnings(now, inactive),
    accounts: () => findAccounts(now, inactive, reportOnly),
    health: () => findHealthInformation(now, inactive),
    oldDeletedAccounts: () => findOldDeletedAccounts(now),
    eventDetails: () => findEventDetails(now),
    participation: () => findParticipation(now),
    payments: () => findPayments(now),
    declinedEnquiries: () => findDeclinedEnquiries(now),
    contactMessages: () => findContactMessages(now),
    emailRecords: () => findEmailRecords(now),
    dataDownloads: () => findDownloads(now),
    workshopQuestions: () => findWorkshopQuestions(now),
    formerSubscribers: () => findFormerSubscribers(now),
  };

  const due: Partial<Record<DeletionRule, number>> = {};
  const done: Partial<Record<DeletionRule, number>> = {};
  let finished = true;
  for (const rule of DELETION_RULES) {
    if (!copied && NEEDS_COPIES.includes(rule)) continue;
    let actions: Action[];
    try {
      actions = await find[rule]();
    } catch (error) {
      console.error(`[privacy] couldn't check the ${rule} rule`, error);
      failed.push(rule);
      continue;
    }
    due[rule] = actions.length;
    if (reportOnly) continue;
    done[rule] = 0;
    for (const act of actions) {
      if (Date.now() > stopAt) {
        finished = false;
        break;
      }
      try {
        if (await act()) done[rule] += 1;
      } catch (error) {
        // One problem mustn't stop the rest. The job fails at the end, so it's noticed.
        console.error(`[privacy] the ${rule} rule failed for one item`, error);
        if (!failed.includes(rule)) failed.push(rule);
      }
    }
    // Accounts are logged one by one as they're deleted.
    if (done[rule] && rule !== "accounts" && rule !== "warnings")
      await db.deletionLog.create({ data: { rule, count: done[rule] } });
  }
  if (!reportOnly) await pruneDeletionList(now);

  if (failed.length) throw new Error(`Deletion rules failed: ${failed.join(", ")}`);
  return { reportOnly, due, done, finished };
}
