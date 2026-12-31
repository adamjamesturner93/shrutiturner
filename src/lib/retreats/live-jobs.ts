import "server-only";

import { RetreatLiveRoomState, type RetreatEventKind } from "@prisma/client";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { setUpRetreatOnlineRoom } from "@/lib/retreats/service";
import { purgeExpiredRetreatChat } from "@/lib/retreats/live-service";
import RetreatLiveReminderEmail from "@/emails/retreat-live-reminder";
import { getEventClearanceStatuses } from "@/lib/retreats/offering-clearance";
import { dayLabel, daysUntil, reminderDaysBefore } from "@/lib/retreats/event-time";
import { getEventNoun } from "@/lib/retreats/presentation";
import { retryPendingEventCancellationRefunds } from "@/lib/retreats/event-cancellation";

const HOUR_MS = 60 * 60 * 1000;

function formatRetreatTime(startsAt: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
    timeZoneName: "short",
  }).format(startsAt);
}

export async function prepareUpcomingRetreatLiveRooms() {
  const now = new Date();
  // The daily run must cover every workshop before the next run.
  const cutoff = new Date(now.getTime() + 48 * HOUR_MS);
  const retreats = await db.retreatDate.findMany({
    where: {
      retreatType: "online",
      startsAt: { gt: now, lte: cutoff },
      status: { in: ["open", "sold_out", "closed"] },
      liveRoomState: RetreatLiveRoomState.unprepared,
    },
    select: { id: true },
  });
  let prepared = 0;
  let failed = 0;
  for (const retreat of retreats) {
    try {
      await setUpRetreatOnlineRoom(retreat.id);
      prepared += 1;
    } catch (error) {
      failed += 1;
      console.error("Failed to prepare online retreat room", { retreatDateId: retreat.id, error });
    }
  }
  return { processed: retreats.length, prepared, failed };
}

async function sendReminder(
  booking: {
    id: string;
    attendees?: { firstName: string; email: string; userId: string | null }[];
    attendeeFirstName: string;
    attendeeEmail: string;
    attendeeUserId: string | null;
    retreatDate: {
      retreatType: string;
      eventKind: RetreatEventKind;
      retreatTitleSnapshot: string;
      retreatLocationSnapshot: string;
      startsAt: Date;
      timezone: string;
    };
  },
  needsHealthCheck: (userId: string | null) => boolean = () => false
) {
  for (const guest of booking.attendees || []) {
    await sendReminder(
      {
        ...booking,
        attendees: undefined,
        attendeeEmail: guest.email,
        attendeeUserId: guest.userId,
        attendeeFirstName: guest.firstName,
      },
      needsHealthCheck
    );
  }
  const { retreatDate } = booking;
  const isOnline = retreatDate.retreatType === "online";
  const eventNoun = getEventNoun(retreatDate);
  const healthCheckNeeded = needsHealthCheck(booking.attendeeUserId);
  const healthPath = `/dashboard/events/${booking.id}/onboarding`;
  const destination =
    healthCheckNeeded && booking.attendeeUserId
      ? healthPath
      : `/dashboard/retreats/${booking.id}${isOnline ? (booking.attendeeUserId ? "/live" : "/setup") : ""}`;
  const joinUrl = booking.attendeeUserId
    ? buildAbsoluteUrl(destination)
    : buildAbsoluteUrl(
        `/login?${isOnline ? "intent=online-workshop&" : ""}email=${encodeURIComponent(booking.attendeeEmail)}&redirect=${encodeURIComponent(destination)}`
      );
  const calendarUrl = buildAbsoluteUrl(`/api/retreats/bookings/${booking.id}/calendar`);
  const dateTime = formatRetreatTime(retreatDate.startsAt, retreatDate.timezone);
  const reminderLabel = dayLabel(retreatDate.startsAt, retreatDate.timezone);
  const title = retreatDate.retreatTitleSnapshot;
  const location = isOnline ? undefined : retreatDate.retreatLocationSnapshot;
  const action = healthCheckNeeded
    ? "Finish your health check"
    : isOnline
      ? "Open workshop"
      : "View your booking";
  await sendPostmarkReactEmail({
    to: booking.attendeeEmail,
    subject: `${title} is coming up ${reminderLabel}`,
    react: RetreatLiveReminderEmail({
      firstName: booking.attendeeFirstName,
      retreatName: title,
      dateTime,
      reminderLabel,
      joinUrl,
      calendarUrl,
      eventNoun,
      location,
      isOnline,
      healthCheckNeeded,
    }),
    textBody: `${title} is coming up ${reminderLabel} (${dateTime}).${location ? `\nWhere: ${location}` : ""}${healthCheckNeeded ? "\nYou can't take part until your health check is finished and Shruti has reviewed it." : ""}\n${action}: ${joinUrl}\nCalendar: ${calendarUrl}`,
    tag: "retreat-live-reminder-24h",
    templateKey: "retreat-live-reminder-24h",
    category: "transactional",
    dispatchMode: "immediate_best_effort",
    // A retry could arrive on the day itself and still say "tomorrow".
    retryable: false,
    metadata: { bookingId: booking.id, reminderTiming: "24h" },
  });
}

export async function resendRetreatLiveAccessEmail(bookingId: string, retreatDateId: string) {
  const booking = await db.retreatBooking.findFirst({
    where: { id: bookingId, retreatDateId },
    include: {
      retreatDate: {
        select: {
          retreatType: true,
          eventKind: true,
          retreatTitleSnapshot: true,
          retreatLocationSnapshot: true,
          startsAt: true,
          timezone: true,
          status: true,
        },
      },
    },
  });
  if (
    !booking ||
    booking.retreatDate.retreatType !== "online" ||
    booking.retreatDate.status === "cancelled"
  ) {
    throw new Error("NOT_FOUND");
  }
  if (!booking.attendeeEmail) throw new Error("ATTENDEE_EMAIL_MISSING");
  await sendReminder(booking);
  return booking;
}

/** Whether today is this event's day for a reminder. A retreat's can catch up on later days. */
function reminderIsDue(
  event: { eventKind: RetreatEventKind; startsAt: Date; timezone: string },
  bookedAt: Date | null,
  now: Date
) {
  const lead = reminderDaysBefore(event.eventKind);
  const days = daysUntil(event.startsAt, event.timezone, now);
  if (days < 1 || days > lead) return false;
  // Someone who booked inside that week was already told how soon it is.
  return lead === 1 || !bookedAt || daysUntil(event.startsAt, event.timezone, bookedAt) > lead;
}

const upcoming = (now: Date) => ({
  status: { in: ["open" as const, "sold_out" as const, "closed" as const] },
  startsAt: { gt: now, lte: new Date(now.getTime() + 8 * 24 * HOUR_MS) },
});

/** Sends one reminder per booking: a week before a retreat, and the day before anything else. */
export async function processRetreatLiveReminders() {
  const now = new Date();
  const bookings = await db.retreatBooking.findMany({
    where: {
      retreatDate: upcoming(now),
      bookingStatus: { in: ["deposit_paid", "balance_due", "paid_in_full"] },
      paymentStatus: { in: ["deposit_paid", "partially_paid", "paid_in_full"] },
    },
    include: {
      attendees: {
        where: { isPrimary: false, status: "claimed", userId: { not: null } },
        select: { firstName: true, email: true, userId: true },
      },
      retreatDate: {
        select: {
          retreatType: true,
          eventKind: true,
          retreatTitleSnapshot: true,
          retreatLocationSnapshot: true,
          startsAt: true,
          timezone: true,
        },
      },
    },
  });
  const due = bookings.filter(
    (booking) =>
      !booking.liveReminder24hSentAt && reminderIsDue(booking.retreatDate, booking.bookedAt, now)
  );
  const clearances = new Map<string, Awaited<ReturnType<typeof getEventClearanceStatuses>>>();
  for (const eventId of new Set(due.map((booking) => booking.retreatDateId)))
    clearances.set(
      eventId,
      await getEventClearanceStatuses(
        eventId,
        due
          .filter((booking) => booking.retreatDateId === eventId)
          .flatMap((booking) =>
            [booking.attendeeUserId, ...booking.attendees.map((guest) => guest.userId)].flatMap(
              (userId) => userId || []
            )
          )
      )
    );
  let sent24h = 0;
  for (const booking of due) {
    const claimed = await db.retreatBooking.updateMany({
      where: { id: booking.id, liveReminder24hSentAt: null },
      data: { liveReminder24hSentAt: new Date() },
    });
    if (!claimed.count) continue;
    try {
      const statuses = clearances.get(booking.retreatDateId);
      await sendReminder(booking, (userId) =>
        Boolean(statuses && (!userId || statuses.get(userId) === "pending_confirmation"))
      );
      sent24h += 1;
    } catch (error) {
      await db.retreatBooking.updateMany({
        where: { id: booking.id },
        data: { liveReminder24hSentAt: null },
      });
      // Carry on, so one bad address cannot stop everyone else's reminder.
      console.error("Failed to send event reminder", { bookingId: booking.id, error });
    }
  }

  const gifts = await db.giftPurchase.findMany({
    where: {
      type: "retreat",
      status: "purchased",
      retreatDate: upcoming(now),
      cancellationRequests: {
        none: { status: { in: ["requested", "approved", "processing", "failed"] } },
      },
    },
    include: { retreatDate: true },
  });
  let giftRemindersSent = 0;
  for (const gift of gifts) {
    if (!gift.retreatDate) continue;
    if (gift.liveReminder24hSentAt || !reminderIsDue(gift.retreatDate, gift.purchasedAt, now))
      continue;
    const claimed = await db.giftPurchase.updateMany({
      where: { id: gift.id, liveReminder24hSentAt: null },
      data: { liveReminder24hSentAt: new Date() },
    });
    if (!claimed.count) continue;
    try {
      const { startsAt, timezone } = gift.retreatDate;
      const dateTime = formatRetreatTime(startsAt, timezone);
      const reminderLabel = dayLabel(startsAt, timezone, now);
      const redemptionUrl = buildAbsoluteUrl(`/gift/redeem/${gift.code}`);
      const sendToBuyer = gift.deliveryTarget === "buyer";
      await sendPostmarkReactEmail({
        to: sendToBuyer ? gift.purchaserEmail : gift.recipientEmail,
        subject: `${gift.retreatDate.retreatTitleSnapshot} is coming up ${reminderLabel}`,
        react: RetreatLiveReminderEmail({
          firstName: sendToBuyer ? gift.purchaserFirstName : gift.recipientFirstName,
          retreatName: gift.retreatDate.retreatTitleSnapshot,
          dateTime,
          reminderLabel,
          eventNoun: getEventNoun(gift.retreatDate),
          isOnline: gift.retreatDate.retreatType === "online",
          joinUrl: redemptionUrl,
          unclaimedGiftFor: gift.recipientFirstName,
        }),
        textBody: `${gift.retreatDate.retreatTitleSnapshot} is coming up ${reminderLabel} (${dateTime}). Redeem and complete setup: ${redemptionUrl}`,
        tag: "retreat-gift-live-reminder-24h",
        templateKey: "retreat-gift-live-reminder-24h",
        category: "transactional",
        dispatchMode: "immediate_best_effort",
        retryable: false,
        metadata: { giftPurchaseId: gift.id, reminderTiming: "24h" },
      });
      giftRemindersSent += 1;
    } catch (error) {
      await db.giftPurchase.update({
        where: { id: gift.id },
        data: { liveReminder24hSentAt: null },
      });
      console.error("Failed to send gift reminder", error);
    }
  }
  return {
    processed: bookings.length,
    sent24h,
    giftsProcessed: gifts.length,
    giftRemindersSent,
  };
}

export async function maintainRetreatLiveSessions() {
  // Let every task finish, even if one fails, then report the failure.
  const [rooms, reminders, chat, cancellations] = await Promise.allSettled([
    prepareUpcomingRetreatLiveRooms(),
    processRetreatLiveReminders(),
    purgeExpiredRetreatChat(),
    retryPendingEventCancellationRefunds(),
  ]);
  const value = <T>(result: PromiseSettledResult<T>) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  };
  return {
    rooms: value(rooms),
    reminders: value(reminders),
    chat: value(chat),
    cancellations: value(cancellations),
  };
}
