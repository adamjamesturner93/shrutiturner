import "server-only";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { eventNotice, sendOnce } from "@/lib/retreats/event-emails";

type Recipient = { email: string; firstName: string; hasBooking: boolean };
const AT_ONCE = 5;
const openCancellation = ["requested", "approved", "processing", "failed"] as const;

/**
 * Everyone coming to an event, once each. Whoever booked is included when their guest has no email
 * address yet, and always when `includeBuyers` is set.
 */
export async function listEventRecipients(
  retreatDateId: string,
  options: { includeBuyers?: boolean; bookedBefore?: Date } = {}
): Promise<Recipient[]> {
  const before = options.bookedBefore ? { createdAt: { lte: options.bookedBefore } } : {};
  const [bookings, gifts] = await Promise.all([
    db.retreatBooking.findMany({
      where: {
        retreatDateId,
        bookingStatus: { in: ["deposit_paid", "balance_due", "paid_in_full"] },
        ...before,
      },
      select: {
        purchaserEmail: true,
        purchaserFirstName: true,
        attendeeEmail: true,
        attendeeFirstName: true,
        attendees: {
          where: { status: { not: "cancelled" } },
          select: { email: true, firstName: true },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    db.giftPurchase.findMany({
      where: {
        retreatDateId,
        status: "purchased",
        cancellationRequests: { none: { status: { in: [...openCancellation] } } },
        ...before,
      },
      select: {
        deliveryTarget: true,
        purchaserEmail: true,
        purchaserFirstName: true,
        recipientEmail: true,
        recipientFirstName: true,
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const recipients = new Map<string, Recipient>();
  const add = (email: string, firstName: string, hasBooking: boolean) => {
    const key = email.trim().toLowerCase();
    if (key && !recipients.has(key)) recipients.set(key, { email: key, firstName, hasBooking });
  };
  for (const booking of bookings) {
    add(booking.attendeeEmail, booking.attendeeFirstName, true);
    for (const attendee of booking.attendees) add(attendee.email, attendee.firstName, true);
    if (options.includeBuyers || booking.attendees.some((attendee) => !attendee.email))
      add(booking.purchaserEmail, booking.purchaserFirstName, true);
  }
  for (const gift of gifts) {
    // A buyer sharing the gift themselves may be keeping it as a surprise.
    if (gift.deliveryTarget === "recipient")
      add(gift.recipientEmail, gift.recipientFirstName, false);
    if (gift.deliveryTarget === "buyer" || options.includeBuyers)
      add(gift.purchaserEmail, gift.purchaserFirstName, false);
  }
  return [...recipients.values()];
}

/** Sends a saved message to anyone who hasn't had it. Safe to run again after an interruption. */
export async function continueEventMessage(messageId: string, timeBudgetMs = 60_000) {
  const deadline = Date.now() + timeBudgetMs;
  const message = await db.eventMessage.findUniqueOrThrow({ where: { id: messageId } });
  if (message.completedAt) return { sent: message.sentCount, remaining: 0 };
  const keyFor = (email: string) => `message:${message.id}:${email}`;
  const recipients = await listEventRecipients(message.retreatDateId, {
    includeBuyers: message.kind === "rescheduled",
    bookedBefore: message.createdAt,
  });
  const done = new Set(
    (
      await db.eventEmailSend.findMany({
        where: { key: { in: recipients.map(({ email }) => keyFor(email)) } },
        select: { key: true },
      })
    ).map(({ key }) => key)
  );
  const waiting = recipients.filter(({ email }) => !done.has(keyFor(email)));
  let failed = 0;
  let index = 0;
  for (; index < waiting.length && Date.now() < deadline; index += AT_ONCE) {
    const results = await Promise.allSettled(
      waiting.slice(index, index + AT_ONCE).map((recipient) =>
        sendOnce(keyFor(recipient.email), message.retreatDateId, () =>
          sendPostmarkReactEmail({
            to: recipient.email,
            ...eventNotice({
              subject: message.subject,
              heading: message.subject,
              greeting: recipient.firstName || "there",
              paragraphs: message.body.split(/\n\s*\n/).filter((text) => text.trim()),
              button: recipient.hasBooking
                ? { label: "View your booking", url: buildAbsoluteUrl("/dashboard/events") }
                : undefined,
              signOff: true,
              templateKey: message.kind === "rescheduled" ? "event-rescheduled" : "event-message",
              metadata: { retreatDateId: message.retreatDateId, eventMessageId: message.id },
            }),
          })
        )
      )
    );
    for (const result of results)
      if (result.status === "rejected") {
        failed += 1;
        console.error("Could not send an event message", result.reason);
      }
  }
  const remaining = Math.max(waiting.length - index, 0) + failed;
  const sent = recipients.length - remaining;
  await db.eventMessage.update({
    where: { id: message.id },
    data: { sentCount: sent, ...(remaining ? {} : { completedAt: new Date() }) },
  });
  return { sent, remaining };
}

export async function createEventMessage(input: {
  retreatDateId: string;
  actorUserId: string;
  subject: string;
  body: string;
}) {
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (!subject || subject.length > 150 || !body || body.length > 5000)
    throw new Error("INVALID_MESSAGE");
  const event = await db.retreatDate.findUnique({
    where: { id: input.retreatDateId },
    select: { id: true, status: true },
  });
  if (!event) throw new Error("NOT_FOUND");
  if (["draft", "cancelled"].includes(event.status)) throw new Error("MESSAGE_NOT_AVAILABLE");
  // A double press must not email everyone twice.
  const recent = await db.eventMessage.findFirst({
    where: {
      retreatDateId: event.id,
      subject,
      body,
      createdAt: { gt: new Date(Date.now() - 10 * 60_000) },
    },
  });
  if (recent) throw new Error("MESSAGE_ALREADY_SENT");
  if (!(await listEventRecipients(event.id)).length) throw new Error("NO_RECIPIENTS");
  const message = await db.eventMessage.create({
    data: { retreatDateId: event.id, subject, body, createdByUserId: input.actorUserId },
  });
  await createAdminActionLog({
    actorUserId: input.actorUserId,
    actionType: "event_message_sent",
    targetType: "retreat_date",
    targetId: event.id,
    metadataJson: { eventMessageId: message.id, subject },
  });
  return message;
}

export async function listEventMessages(retreatDateId: string) {
  const [messages, recipients] = await Promise.all([
    db.eventMessage.findMany({
      where: { retreatDateId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        kind: true,
        subject: true,
        body: true,
        createdAt: true,
        completedAt: true,
        sentCount: true,
      },
    }),
    listEventRecipients(retreatDateId),
  ]);
  return {
    recipientCount: recipients.length,
    messages: messages.map((message) => ({
      ...message,
      createdAt: message.createdAt.toISOString(),
      completedAt: message.completedAt?.toISOString() || null,
    })),
  };
}
