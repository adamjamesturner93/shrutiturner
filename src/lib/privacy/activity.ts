import "server-only";

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

type Client = Prisma.TransactionClient | typeof db;

const HELD_PLACE = ["deposit_paid", "balance_due", "paid_in_full"] as const;
const OPEN_REQUEST = ["requested", "approved", "processing"] as const;

/** Adds calendar months, keeping to the end of shorter ones: 31 August less 6 is 28 February. */
export function addMonths(date: Date, months: number) {
  const next = new Date(date);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return next;
}

const latest = (dates: Array<Date | null | undefined>) =>
  dates.reduce<Date | null>((best, date) => (date && (!best || date > best) ? date : best), null);

export type Activity = {
  /** What they have now, coming up, or paid for and unused, in words they'd recognise. */
  current: string[];
  /** A payment that carries on by itself until someone cancels it in Stripe. */
  hasLiveSubscription: boolean;
  /** When they were last active. Someone with anything current is active now. */
  activeUntil: Date;
};

/** Everything that makes someone active, other than being staff. */
export async function getActivity(
  userId: string,
  now = new Date(),
  client: Client = db
): Promise<Activity> {
  const user = await client.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, lastActiveAt: true },
  });
  const email = { equals: user.email, mode: "insensitive" as const };

  const bookings = await client.retreatBooking.findMany({
    where: {
      OR: [
        { purchaserUserId: userId },
        { attendeeUserId: userId },
        { purchaserEmail: email },
        { attendees: { some: { OR: [{ userId }, { email }], status: { not: "cancelled" } } } },
      ],
    },
    select: {
      bookingStatus: true,
      holdExpiresAt: true,
      retreatDate: { select: { retreatTitleSnapshot: true, endsAt: true } },
      cancellationRequests: {
        where: { status: { in: [...OPEN_REQUEST] } },
        select: { id: true },
      },
      refunds: { where: { status: { in: ["pending", "processing"] } }, select: { id: true } },
    },
  });
  const gifts = await client.giftPurchase.findMany({
    where: {
      status: "purchased",
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        { OR: [{ purchaserUserId: userId }, { purchaserEmail: email }, { recipientEmail: email }] },
      ],
    },
    select: { productTitleSnapshot: true },
  });
  const coaching = await client.coachingClientProfile.findUnique({
    where: { userId },
    include: { subscriptionProjection: true },
  });
  const enquiries = await client.coachingApplication.count({
    where: { userId, status: { notIn: ["declined", "withdrawn", "converted"] } },
  });
  const replays = await client.replayEntitlement.count({
    where: { userId, revokedAt: null, endsAt: { gt: now } },
  });
  const onlineReplays = await client.retreatOnlineAccessEntitlement.count({
    where: { userId, replayAccessEnabled: true, replayExpiresAt: { gt: now } },
  });
  const disputes = await client.billingDisputeCase.count({ where: { userId, status: "open" } });

  const current = new Set<string>();
  const ended: Date[] = [];
  for (const booking of bookings) {
    const { retreatTitleSnapshot: title, endsAt } = booking.retreatDate;
    const held = (HELD_PLACE as readonly string[]).includes(booking.bookingStatus);
    if (held && endsAt > now) current.add(`A booking for ${title}`);
    else if (held) ended.push(endsAt);
    else if (
      booking.bookingStatus === "pending" &&
      booking.holdExpiresAt &&
      booking.holdExpiresAt > now
    )
      current.add(`A booking being paid for: ${title}`);
    if (booking.cancellationRequests.length || booking.refunds.length)
      current.add(`A cancellation or refund for ${title}`);
  }
  for (const gift of gifts) current.add(`An unused gift: ${gift.productTitleSnapshot}`);

  const subscription = coaching?.subscriptionProjection;
  const hasLiveSubscription = Boolean(
    subscription &&
    !subscription.endedAt &&
    !["canceled", "incomplete_expired"].includes(subscription.status)
  );
  if (coaching && coaching.status !== "completed") current.add("Coaching");
  else if (coaching) ended.push(coaching.completedAt || coaching.updatedAt);
  if (hasLiveSubscription) current.add("A coaching subscription");
  if (enquiries) current.add("A coaching enquiry");
  if (replays || onlineReplays) current.add("A recording you can still watch");
  if (disputes) current.add("A payment dispute");

  return {
    current: [...current],
    hasLiveSubscription,
    activeUntil: current.size ? now : (latest([user.lastActiveAt, ...ended]) as Date),
  };
}

/**
 * When someone's last activity with exercise ended, from the lasting records. `current` means it
 * hasn't. Null means they never took part.
 */
export async function getLastParticipation(
  person: { userId?: string | null; email?: string | null },
  client: Client = db
): Promise<Date | "current" | null> {
  const match: Prisma.ParticipationPersonWhereInput[] = [
    ...(person.userId ? [{ userId: person.userId }] : []),
    ...(person.email ? [{ email: person.email.trim().toLowerCase() }] : []),
  ];
  if (!match.length) return null;
  const matched = await client.participationPerson.findMany({
    where: { OR: match },
    select: { id: true, joinedToId: true },
  });
  const mainIds = matched.map(({ id, joinedToId }) => joinedToId || id);
  const people = await client.participationPerson.findMany({
    where: { OR: [{ id: { in: mainIds } }, { joinedToId: { in: mainIds } }] },
    select: { records: { where: { type: "activity" }, select: { endsAt: true } } },
  });
  const ends = people.flatMap(({ records }) => records.map(({ endsAt }) => endsAt));
  if (!ends.length) return null;
  return ends.some((end) => !end) ? "current" : latest(ends);
}
