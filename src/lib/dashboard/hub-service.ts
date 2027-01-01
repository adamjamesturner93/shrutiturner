import "server-only";
import { db } from "@/lib/db";
import { appNow } from "@/lib/testing/clock";
import { eventClearanceState } from "@/lib/retreats/offering-clearance";
import { clearanceLabels } from "@/lib/retreats/clearance-policy";
import {
  bookingSummary,
  consolidateActions,
  resolveHubEventPresentation,
  type HubAction,
} from "./hub-presentation";
import { getRetreatTemplates } from "@/lib/content";
import { getOpenReplays } from "@/lib/retreats/workshop-replay";

export async function getClientHub(userId: string) {
  const now = appNow();
  const [user, coaching, bookings] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { firstName: true } }),
    db.coachingClientProfile.findUnique({
      where: { userId },
      select: {
        status: true,
        nextCheckInDueAt: true,
        tier: true,
      },
    }),
    db.retreatBooking.findMany({
      where: {
        OR: [
          { purchaserUserId: userId },
          { attendeeUserId: userId },
          { attendees: { some: { userId } } },
        ],
        bookingStatus: { not: "pending" },
      },
      select: {
        id: true,
        purchaserUserId: true,
        attendeeUserId: true,
        attendeeCount: true,
        retreatDateId: true,
        attendees: { where: { userId }, select: { userId: true } },
        bookingStatus: true,
        paymentStatus: true,
        balanceAmountPence: true,
        balancePaidPence: true,
        balanceDueAt: true,
        instalments: { select: { status: true, dueAt: true, amountPence: true } },
        retreatDate: {
          select: {
            retreatTitleSnapshot: true,
            retreatSlug: true,
            retreatLocationSnapshot: true,
            startsAt: true,
            endsAt: true,
            retreatType: true,
            eventKind: true,
            timezone: true,
            experience: { select: { publishedContentJson: true } },
          },
        },
      },
      orderBy: { retreatDate: { startsAt: "asc" } },
    }),
  ]);
  const nav = [
    { label: "Dashboard", href: "/dashboard" },
    ...(coaching ? [{ label: "Coaching", href: "/dashboard/coaching" }] : []),
    ...(bookings.length ? [{ label: "Events", href: "/dashboard/events" }] : []),
    { label: "Account", href: "/dashboard/account" },
  ];
  const actions: HubAction[] = [];
  const grouped = new Map<string, typeof bookings>();
  for (const b of bookings)
    grouped.set(b.retreatDateId, [...(grouped.get(b.retreatDateId) || []), b]);
  const legacyTemplates = bookings.some((b) => !b.retreatDate.experience)
    ? await getRetreatTemplates()
    : [];
  const replays = await getOpenReplays(userId, now);
  const events = await Promise.all(
    [...grouped.entries()].map(async ([id, rows]) => {
      const date = rows[0].retreatDate;
      const summaries = rows.map((b) => bookingSummary(b, userId, now));
      const active = summaries.filter((b) => b.active);
      const past = date.endsAt < now || !active.length;
      const participating = rows.find(
        (b) =>
          (b.attendeeUserId === userId || b.attendees.length) &&
          !["cancelled", "refunded"].includes(b.bookingStatus)
      );
      const readiness = participating && !past ? await eventClearanceState(userId, id) : null;
      const href = summaries.length === 1 ? summaries[0].href : `/dashboard/events/${id}`;
      const groupId = `event:${id}`;
      const base = {
        groupId,
        title: date.retreatTitleSnapshot,
        at: date.startsAt.toISOString(),
        timezone: date.timezone,
        online: date.retreatType === "online",
        location: date.retreatLocationSnapshot,
      };
      if (readiness?.required && !readiness.canExercise)
        actions.push({
          ...base,
          id: `event-health:${id}`,
          detail: clearanceLabels[readiness.status],
          href: `/dashboard/events/${participating!.id}/onboarding`,
          label: "Review health information",
          rank: readiness.status === "pending_confirmation" ? 0 : 4,
          actionable: readiness.status === "pending_confirmation",
        });
      const due = active.filter((b) => b.due);
      const outstanding = active.filter((b) => b.outstanding);
      if (!past && due.length)
        actions.push({
          ...base,
          id: `balance:${id}`,
          detail:
            due.length === 1
              ? "Your remaining balance is due."
              : `${due.length} bookings have a balance due.`,
          href: due.length === 1 ? `${due[0].href}#payment` : href,
          label: due.length === 1 ? "Pay balance" : "Manage bookings",
          rank: 1,
          actionable: true,
          secondaryHref: href,
          secondaryLabel: summaries.length === 1 ? "View booking" : "View bookings",
        });
      if (!past && date.startsAt >= now && date.startsAt.getTime() <= now.getTime() + 7 * 86400000)
        actions.push({
          ...base,
          id: `upcoming:${id}`,
          detail: "Your event is coming up.",
          href,
          label: summaries.length > 1 ? "Manage bookings" : "View booking",
          rank: 2,
          actionable: true,
        });
      const presentation = resolveHubEventPresentation(date, legacyTemplates);
      return {
        id,
        title: date.retreatTitleSnapshot,
        type: presentation.type,
        startsAt: date.startsAt.toISOString(),
        endsAt: date.endsAt.toISOString(),
        timezone: date.timezone,
        online: date.retreatType === "online",
        location: date.retreatLocationSnapshot,
        image: presentation.image,
        imageAlt: presentation.imageAlt,
        imagePosition: presentation.imagePosition,
        past,
        /** When this person's replay access ends, if they have one to watch now. */
        replayUntil: replays.get(id)?.toISOString() || null,
        href,
        bookings: summaries,
        attendeeCount: active.reduce((sum, b) => sum + b.attendeeCount, 0),
        bookingCount: summaries.length,
        status: !active.length
          ? summaries[0].status
          : due.length
            ? "Balance due"
            : outstanding.length
              ? "Balance outstanding"
              : active.every((b) => b.status === "Paid in full")
                ? "Paid in full"
                : "Booking confirmed",
        balanceSummary: outstanding.length
          ? `${outstanding.length === 1 ? "One booking has" : `${outstanding.length} bookings have`} an outstanding balance.`
          : null,
        requiresConfirmation:
          readiness?.required &&
          !readiness.canExercise &&
          readiness.status === "pending_confirmation",
        onboardingHref: participating ? `/dashboard/events/${participating.id}/onboarding` : null,
      };
    })
  );
  return {
    firstName: user.firstName,
    nav,
    coaching: coaching
      ? {
          status: coaching.status,
          tier: coaching.tier,
          nextCheckInAt: coaching.nextCheckInDueAt?.toISOString() || null,
        }
      : null,
    events,
    actions: consolidateActions(actions),
  };
}
