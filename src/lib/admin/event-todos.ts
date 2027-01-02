import "server-only";
import type { EventAdminTodoDto } from "@/lib/api/types";
import { disputeUrl, getDisputeReplyBy } from "@/lib/billing/dispute-service";
import { db } from "@/lib/db";
import { findEventsToCheck } from "@/lib/privacy/totals";
import { awaitingClearance, currentClearanceStatus } from "@/lib/retreats/clearance-policy";
import { daysUntil } from "@/lib/retreats/event-time";
import { appNow } from "@/lib/testing/clock";

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;
const money = (pence: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);

type EventRef = { id: string; retreatTitleSnapshot: string };
const eventSelect = { id: true, retreatTitleSnapshot: true } as const;
const activeBooking = { in: ["deposit_paid", "balance_due", "paid_in_full"] as const };

function groupByEvent<T>(rows: T[], eventOf: (row: T) => EventRef | null) {
  const groups = new Map<string, { event: EventRef; rows: T[] }>();
  for (const row of rows) {
    const event = eventOf(row);
    if (!event) continue;
    const group = groups.get(event.id) || { event, rows: [] };
    group.rows.push(row);
    groups.set(event.id, group);
  }
  return [...groups.values()];
}

/** People who have finished their health check and can't take part until it is reviewed. */
async function clearanceTodos(now: Date): Promise<EventAdminTodoDto[]> {
  const events = await db.retreatDate.findMany({
    where: {
      requiresOfferingClearance: true,
      status: { in: ["open", "sold_out", "closed"] },
      endsAt: { gt: now },
    },
    select: { ...eventSelect, startsAt: true, timezone: true },
  });
  if (!events.length) return [];
  const [clearances, bookings] = await Promise.all([
    db.offeringClearance.findMany({
      where: {
        offeringKey: { in: events.map((event) => `event:${event.id}`) },
        status: { in: ["ready", "pending_review"] },
      },
      include: {
        user: {
          select: {
            healthProfile: { select: { lastUpdatedAt: true, reviewRequestedAt: true } },
          },
        },
      },
    }),
    db.retreatBooking.findMany({
      where: {
        retreatDateId: { in: events.map((event) => event.id) },
        bookingStatus: { in: [...activeBooking.in] },
      },
      select: {
        retreatDateId: true,
        attendeeUserId: true,
        attendees: { where: { status: { not: "cancelled" } }, select: { userId: true } },
      },
    }),
  ]);
  const booked = new Set(
    bookings.flatMap((booking) =>
      [booking.attendeeUserId, ...booking.attendees.map((attendee) => attendee.userId)].map(
        (userId) => `event:${booking.retreatDateId}:${userId}`
      )
    )
  );
  return events.flatMap((event) => {
    const waiting = clearances.filter(
      (clearance) =>
        clearance.offeringKey === `event:${event.id}` &&
        booked.has(`${clearance.offeringKey}:${clearance.userId}`) &&
        !clearance.user.healthProfile?.reviewRequestedAt &&
        awaitingClearance(
          currentClearanceStatus(
            clearance,
            clearance.user.healthProfile?.lastUpdatedAt.toISOString() || null
          )
        )
    ).length;
    if (!waiting) return [];
    const days = daysUntil(event.startsAt, event.timezone, now);
    return {
      id: `clearance:${event.id}`,
      title: `${plural(waiting, "health check")} to review: ${event.retreatTitleSnapshot}`,
      detail: `${waiting === 1 ? "They" : "They all"} need your clearance to take part. The event ${days <= 0 ? "is today" : days === 1 ? "is tomorrow" : `is in ${days} days`}.`,
      href: `/admin/retreats/${event.id}/clearance`,
      label: "Review",
      urgent: days <= 3,
    };
  });
}

async function overdueTodos(now: Date): Promise<EventAdminTodoDto[]> {
  const bookings = await db.retreatBooking.findMany({
    where: {
      bookingStatus: { in: ["deposit_paid", "balance_due"] },
      balanceAmountPence: { gt: 0 },
      balanceDueAt: { lt: now },
      retreatDate: { status: { not: "cancelled" }, endsAt: { gt: now } },
    },
    select: { balanceAmountPence: true, retreatDate: { select: eventSelect } },
  });
  return groupByEvent(bookings, (booking) => booking.retreatDate).map(({ event, rows }) => ({
    id: `overdue:${event.id}`,
    title: `${plural(rows.length, "overdue balance")}: ${event.retreatTitleSnapshot}`,
    detail: `${money(rows.reduce((sum, row) => sum + row.balanceAmountPence, 0))} is still to be paid.`,
    href: `/admin/retreats/${event.id}?view=payments&filter=overdue`,
    label: "View payments",
    urgent: true,
  }));
}

async function cancellationTodos(): Promise<EventAdminTodoDto[]> {
  const where = { status: { in: ["requested" as const, "failed" as const] } };
  const [bookings, gifts] = await Promise.all([
    db.retreatCancellationRequest.findMany({
      where,
      select: {
        status: true,
        source: true,
        booking: { select: { retreatDate: { select: eventSelect } } },
      },
    }),
    db.giftCancellationRequest.findMany({
      where,
      select: {
        status: true,
        source: true,
        giftPurchase: { select: { retreatDate: { select: eventSelect } } },
      },
    }),
  ]);
  const rows = [
    ...bookings.map((row) => ({ ...row, event: row.booking.retreatDate as EventRef | null })),
    ...gifts.map((row) => ({ ...row, event: row.giftPurchase.retreatDate })),
  ];
  const requests = rows.filter((row) => row.status === "requested" && row.source === "customer");
  const failed = rows.filter((row) => row.status === "failed");
  return [
    ...groupByEvent(failed, (row) => row.event).map(({ event, rows: group }) => ({
      id: `refund:${event.id}`,
      title: `${plural(group.length, "refund")} failed: ${event.retreatTitleSnapshot}`,
      detail: group.every((row) => row.source === "event_cancelled")
        ? "The site tries again every morning. If it keeps failing, check the payment in Stripe."
        : "Open the event's payments to try again.",
      href: `/admin/retreats/${event.id}?view=payments`,
      label: "View payments",
      urgent: true,
    })),
    ...groupByEvent(requests, (row) => row.event).map(({ event, rows: group }) => ({
      id: `cancellation:${event.id}`,
      title: `${plural(group.length, "cancellation request")}: ${event.retreatTitleSnapshot}`,
      detail: "Waiting for you to approve or decline.",
      href: `/admin/retreats/${event.id}?view=payments`,
      label: "Review",
      urgent: false,
    })),
  ];
}

async function disputeTodos(): Promise<EventAdminTodoDto[]> {
  const disputes = await db.billingDisputeCase.findMany({
    where: { status: "open" },
    orderBy: { openedAt: "asc" },
    select: { id: true, stripeDisputeId: true, purchaserEmail: true, payloadJson: true },
  });
  return disputes.map((dispute) => {
    const replyBy = getDisputeReplyBy(dispute.payloadJson);
    return {
      id: `dispute:${dispute.id}`,
      title: `Card payment disputed${dispute.purchaserEmail ? ` by ${dispute.purchaserEmail}` : ""}`,
      detail: replyBy
        ? `Reply in Stripe by ${replyBy}, or the bank will usually side with the customer.`
        : "Check in Stripe whether a reply is needed.",
      href: disputeUrl(dispute.stripeDisputeId),
      label: "Open in Stripe",
      urgent: true,
    };
  });
}

/** Only people who took part get a lasting record, and nothing else says who came in person. */
async function attendanceTodos(now: Date): Promise<EventAdminTodoDto[]> {
  return (await findEventsToCheck(now))
    .filter(({ endsAt }) => endsAt <= now)
    .map((event) => ({
      id: `attendance:${event.id}`,
      title: `Did everyone come? ${event.title}`,
      detail: `Untick anyone who didn't, before ${event.checkBy.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" })}.`,
      href: "/admin/totals",
      label: "Check who came",
      urgent: false,
    }));
}

export async function getEventAdminTodos(now = appNow()): Promise<EventAdminTodoDto[]> {
  const todos = (
    await Promise.all([
      disputeTodos(),
      clearanceTodos(now),
      overdueTodos(now),
      cancellationTodos(),
      attendanceTodos(now),
    ])
  ).flat();
  return [...todos.filter((todo) => todo.urgent), ...todos.filter((todo) => !todo.urgent)];
}
