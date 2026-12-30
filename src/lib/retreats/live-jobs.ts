import "server-only";

import { RetreatLiveRoomState } from "@prisma/client";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { setUpRetreatOnlineRoom } from "@/lib/retreats/service";
import { purgeExpiredRetreatChat } from "@/lib/retreats/live-service";
import RetreatLiveReminderEmail from "@/emails/retreat-live-reminder";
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

function calendarDay(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Calendar days from now until the workshop, counted in the workshop's own timezone. */
function daysUntil(startsAt: Date, timeZone: string, now = new Date()) {
  return Math.round(
    (Date.parse(calendarDay(startsAt, timeZone)) - Date.parse(calendarDay(now, timeZone))) /
      (24 * HOUR_MS)
  );
}

function reminderDay(startsAt: Date, timeZone: string) {
  const days = daysUntil(startsAt, timeZone);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone });
  return `on ${date.format(startsAt)}`;
}

async function sendReminder(booking: {
  id: string;
  attendees?: { firstName: string; email: string; userId: string | null }[];
  attendeeFirstName: string;
  attendeeEmail: string;
  attendeeUserId: string | null;
  retreatDate: {
    retreatTitleSnapshot: string;
    startsAt: Date;
    timezone: string;
  };
}) {
  for (const guest of booking.attendees || []) {
    await sendReminder({
      ...booking,
      attendees: undefined,
      attendeeEmail: guest.email,
      attendeeUserId: guest.userId,
      attendeeFirstName: guest.firstName,
    });
  }
  const destination = `/dashboard/retreats/${booking.id}/${booking.attendeeUserId ? "live" : "setup"}`;
  const joinUrl = booking.attendeeUserId
    ? buildAbsoluteUrl(destination)
    : buildAbsoluteUrl(
        `/login?intent=online-workshop&email=${encodeURIComponent(booking.attendeeEmail)}&redirect=${encodeURIComponent(destination)}`
      );
  const calendarUrl = buildAbsoluteUrl(`/api/retreats/bookings/${booking.id}/calendar`);
  const dateTime = formatRetreatTime(booking.retreatDate.startsAt, booking.retreatDate.timezone);
  const reminderLabel = reminderDay(booking.retreatDate.startsAt, booking.retreatDate.timezone);
  await sendPostmarkReactEmail({
    to: booking.attendeeEmail,
    subject: `${booking.retreatDate.retreatTitleSnapshot} is coming up ${reminderLabel}`,
    react: RetreatLiveReminderEmail({
      firstName: booking.attendeeFirstName,
      retreatName: booking.retreatDate.retreatTitleSnapshot,
      dateTime,
      reminderLabel,
      joinUrl,
      calendarUrl,
    }),
    textBody: `${booking.retreatDate.retreatTitleSnapshot} is coming up ${reminderLabel} (${dateTime}).\nOpen workshop: ${joinUrl}\nCalendar: ${calendarUrl}`,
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
          retreatTitleSnapshot: true,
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

/** Sends one reminder per booking, on the day before the workshop. */
export async function processRetreatLiveReminders() {
  const now = new Date();
  const bookings = await db.retreatBooking.findMany({
    where: {
      retreatDate: {
        retreatType: "online",
        status: { not: "cancelled" },
        startsAt: { gt: now, lte: new Date(now.getTime() + 48 * HOUR_MS) },
      },
      bookingStatus: { in: ["deposit_paid", "balance_due", "paid_in_full"] },
      paymentStatus: { in: ["deposit_paid", "partially_paid", "paid_in_full"] },
    },
    include: {
      attendees: {
        where: { isPrimary: false, status: "claimed", userId: { not: null } },
        select: { firstName: true, email: true, userId: true },
      },
      retreatDate: {
        select: { retreatTitleSnapshot: true, startsAt: true, timezone: true },
      },
    },
  });
  let sent24h = 0;
  for (const booking of bookings) {
    const { startsAt, timezone } = booking.retreatDate;
    if (booking.liveReminder24hSentAt || daysUntil(startsAt, timezone, now) !== 1) continue;
    const claimed = await db.retreatBooking.updateMany({
      where: { id: booking.id, liveReminder24hSentAt: null },
      data: { liveReminder24hSentAt: new Date() },
    });
    if (!claimed.count) continue;
    try {
      await sendReminder(booking);
      sent24h += 1;
    } catch (error) {
      await db.retreatBooking.updateMany({
        where: { id: booking.id },
        data: { liveReminder24hSentAt: null },
      });
      // Carry on, so one bad address cannot stop everyone else's reminder.
      console.error("Failed to send online workshop reminder", { bookingId: booking.id, error });
    }
  }

  const gifts = await db.giftPurchase.findMany({
    where: {
      type: "retreat",
      status: "purchased",
      retreatDate: {
        retreatType: "online",
        status: { not: "cancelled" },
        startsAt: { gt: now, lte: new Date(now.getTime() + 48 * HOUR_MS) },
      },
      cancellationRequests: {
        none: { status: { in: ["requested", "approved", "processing", "failed"] } },
      },
    },
    include: { retreatDate: true },
  });
  let giftRemindersSent = 0;
  for (const gift of gifts) {
    if (!gift.retreatDate) continue;
    const { startsAt, timezone } = gift.retreatDate;
    if (gift.liveReminder24hSentAt || daysUntil(startsAt, timezone, now) !== 1) continue;
    const claimed = await db.giftPurchase.updateMany({
      where: { id: gift.id, liveReminder24hSentAt: null },
      data: { liveReminder24hSentAt: new Date() },
    });
    if (!claimed.count) continue;
    try {
      const dateTime = formatRetreatTime(gift.retreatDate.startsAt, gift.retreatDate.timezone);
      const redemptionUrl = buildAbsoluteUrl(`/gift/redeem/${gift.code}`);
      const sendToBuyer = gift.deliveryTarget === "buyer";
      await sendPostmarkReactEmail({
        to: sendToBuyer ? gift.purchaserEmail : gift.recipientEmail,
        subject: `${gift.retreatDate.retreatTitleSnapshot} is coming up tomorrow`,
        react: RetreatLiveReminderEmail({
          firstName: sendToBuyer ? gift.purchaserFirstName : gift.recipientFirstName,
          retreatName: gift.retreatDate.retreatTitleSnapshot,
          dateTime,
          reminderLabel: "tomorrow",
          joinUrl: redemptionUrl,
          calendarUrl: buildAbsoluteUrl(`/retreats/${gift.retreatDate.retreatSlug}`),
        }),
        textBody: `${gift.retreatDate.retreatTitleSnapshot} is coming up tomorrow (${dateTime}). Redeem and complete setup: ${redemptionUrl}`,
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
      console.error("Failed to send online workshop gift reminder", error);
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
