import "server-only";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { eventNotice, sendOnce } from "@/lib/retreats/event-emails";
import { continueEventMessage } from "@/lib/retreats/event-messages";
import { daysUntil } from "@/lib/retreats/event-time";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";
import {
  getAdminRegistrationRows,
  sendRetreatRegistrationInvitation,
} from "@/lib/retreats/registration-service";
import { sendRetreatBalanceDueEmails } from "@/lib/retreats/service";
import { balanceDate } from "@/lib/retreats/stirling";

const DAY_MS = 86400000;
const running = { in: ["open" as const, "sold_out" as const, "closed" as const] };
const confirmed = {
  in: ["deposit_paid" as const, "balance_due" as const, "paid_in_full" as const],
};

/** Reminds anyone who hasn't finished their details or health check, once, shortly before the event. */
export async function processSetupReminders(now = new Date()) {
  const events = await db.retreatDate.findMany({
    where: { status: running, startsAt: { gt: now, lte: new Date(now.getTime() + 11 * DAY_MS) } },
    select: { id: true, startsAt: true, timezone: true, eventKind: true },
  });
  let sent = 0;
  let failed = 0;
  for (const event of events) {
    const days = daysUntil(event.startsAt, event.timezone, now);
    if (days < 1 || days > (event.eventKind === "residential_retreat" ? 10 : 3)) continue;
    const attendees = await db.retreatAttendee.findMany({
      where: {
        status: { not: "cancelled" },
        // New bookings were asked to do this when they booked.
        createdAt: { lt: new Date(now.getTime() - DAY_MS) },
        booking: { retreatDateId: event.id, bookingStatus: confirmed },
      },
      select: { id: true },
    });
    const eligible = new Set(attendees.map(({ id }) => id));
    const rows = await getAdminRegistrationRows(event.id);
    for (const row of rows) {
      if (row.complete || !eligible.has(row.id) || !row.invitationEmail) continue;
      try {
        if (
          await sendOnce(`setup:${row.id}`, event.id, () =>
            sendRetreatRegistrationInvitation(row.id, { reminder: true })
          )
        )
          sent += 1;
      } catch (error) {
        failed += 1;
        console.error("Could not send a setup reminder", { attendeeId: row.id, error });
      }
    }
  }
  return { sent, failed };
}

type BalanceStage = "14-days" | "3-days" | "overdue";
export function balanceStage(daysLeft: number): BalanceStage | null {
  if (daysLeft < 0) return "overdue";
  if (daysLeft <= 3) return "3-days";
  if (daysLeft <= 14) return "14-days";
  return null;
}

/** Asks for unpaid balances 14 and 3 days before they are due, and once when overdue. */
export async function processBalanceReminders(now = new Date()) {
  const bookings = await db.retreatBooking.findMany({
    where: {
      bookingStatus: { in: ["deposit_paid", "balance_due"] },
      paymentStatus: { in: ["deposit_paid", "partially_paid"] },
      balanceAmountPence: { gt: 0 },
      balancePaymentUrlToken: { not: null },
      cancellationRequests: {
        none: { status: { in: ["requested", "approved", "processing", "failed"] } },
      },
      retreatDate: { status: running, startsAt: { gt: now } },
    },
    include: {
      retreatDate: true,
      instalments: { where: { status: "pending" }, orderBy: { sequence: "asc" }, take: 1 },
    },
  });
  let sent = 0;
  let failed = 0;
  const overdue = new Map<string, typeof bookings>();
  for (const booking of bookings) {
    const instalment = booking.instalments[0];
    const due = balanceDate(booking.retreatDate, booking.balanceDueAt, instalment?.dueAt);
    if (!due) continue;
    const stage = balanceStage(daysUntil(due, booking.retreatDate.timezone, now));
    if (!stage) continue;
    // Their booking or a reminder from Shruti has only just told them.
    const lastTold = Math.max(
      booking.bookedAt.getTime(),
      instalment?.lastReminderSentAt?.getTime() || 0
    );
    if (stage !== "overdue" && now.getTime() - lastTold < 3 * DAY_MS) continue;
    try {
      const first = await sendOnce(
        `balance:${booking.id}:${stage}:${due.toISOString()}`,
        booking.retreatDateId,
        async () => {
          const result = await sendRetreatBalanceDueEmails({
            retreatDateId: booking.retreatDateId,
            bookingIds: [booking.id],
            mode: stage === "overdue" ? "overdue" : "chaser",
          });
          if (result.sent !== 1) throw new Error("BALANCE_REMINDER_NOT_SENT");
        }
      );
      if (!first) continue;
      sent += 1;
      if (stage === "overdue")
        overdue.set(booking.retreatDateId, [
          ...(overdue.get(booking.retreatDateId) || []),
          booking,
        ]);
    } catch (error) {
      failed += 1;
      console.error("Could not send a balance reminder", { bookingId: booking.id, error });
    }
  }
  for (const [retreatDateId, rows] of overdue) {
    const title = rows[0].retreatDate.retreatTitleSnapshot;
    await sendRetreatOperationalEmail(
      eventNotice({
        subject: `Balance overdue: ${title}`,
        heading: rows.length === 1 ? "A balance is overdue" : `${rows.length} balances are overdue`,
        paragraphs: [
          `These bookings for ${title} are past their due date. Each person has just been sent a reminder with a payment link.`,
          rows
            .map(
              (row) =>
                `${row.purchaserFirstName} ${row.purchaserLastName}: ${new Intl.NumberFormat("en-GB", { style: "currency", currency: row.currency }).format(row.balanceAmountPence / 100)}`
            )
            .join("\n"),
        ],
        button: {
          label: "View payments",
          url: buildAbsoluteUrl(`/admin/retreats/${retreatDateId}?view=payments&filter=overdue`),
        },
        templateKey: "event-balance-overdue",
        metadata: { retreatDateId },
      })
    ).catch((error) => console.error("Could not tell the coach about overdue balances", error));
  }
  return { sent, failed };
}

/** Finishes messages to attendees that were cut short. */
export async function finishEventMessages(now = new Date()) {
  const messages = await db.eventMessage.findMany({
    where: {
      completedAt: null,
      createdAt: { gt: new Date(now.getTime() - 3 * DAY_MS) },
      retreatDate: { status: { not: "cancelled" } },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  let remaining = 0;
  for (const message of messages) remaining += (await continueEventMessage(message.id)).remaining;
  return { messages: messages.length, remaining };
}

export async function processEventEmails() {
  // Let every task finish, even if one fails, then report the failure.
  const [setup, balances, messages] = await Promise.allSettled([
    processSetupReminders(),
    processBalanceReminders(),
    finishEventMessages(),
  ]);
  const value = <T>(result: PromiseSettledResult<T>) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  };
  return { setup: value(setup), balances: value(balances), messages: value(messages) };
}
