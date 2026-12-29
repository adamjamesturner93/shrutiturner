import "server-only";
import {
  GiftPurchaseStatus,
  RetreatPaymentStatus,
  RetreatRefundStatus,
  type Prisma,
} from "@prisma/client";
import type Stripe from "stripe";
import RetreatPaymentReturnedEmail, {
  paymentReturnedText,
  type RetreatPaymentReturnedEmailProps,
} from "@/emails/retreat-payment-returned";
import { getStripeClient } from "@/lib/billing/stripe-client";
import { db } from "@/lib/db";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";
import {
  formatPayment,
  paymentFailedCopy,
  paymentReturnedCopy,
  type PaymentReturnedReason,
  type PaymentReturnedState,
} from "@/lib/retreats/payment-copy";

/**
 * Payments that cannot be used: the place has gone, the booking was cancelled, or the same amount
 * was already paid. The webhook handlers record the return in the same transaction that decides on
 * it, then call Stripe. Until Stripe accepts the refund the record stays "pending", so a repeated
 * payment notice tries again.
 *
 * A booking's return is a RetreatRefund without a cancellation request. It never counts towards
 * what was paid or refunded for the booking itself. A gift's return is kept on the gift, which has
 * no purchase date because it was never bought:
 *   pending     cancelled, no refund ID
 *   processing  cancelled, refund ID and amount
 *   succeeded   refunded
 *   failed      cancelled, refund ID and no amount
 */
const KIND = "retreat_unapplied_payment";
type ReturnReference = { retreatRefundId: string } | { giftPurchaseId: string };
type RefundResult = Pick<
  Stripe.Refund,
  "id" | "status" | "amount" | "failure_reason" | "destination_details" | "next_action"
>;

/** The earlier return of this payment, if there is one. Call with the date locked. */
export async function findBookingReturn(
  tx: Prisma.TransactionClient,
  bookingId: string,
  paymentIntentId: string
) {
  const returns = await tx.retreatRefund.findMany({
    where: { bookingId, cancellationRequestId: null },
  });
  for (const { id, status, stripeRefundIdsJson: details } of returns)
    if (
      details &&
      typeof details === "object" &&
      "paymentIntentId" in details &&
      details.paymentIntentId === paymentIntentId
    )
      return { id, status, reason: details.reason as PaymentReturnedReason };
  return null;
}

export async function recordBookingReturn(
  tx: Prisma.TransactionClient,
  input: {
    booking: { id: string; currency: string };
    paymentIntentId: string;
    amountPence: number;
    reason: PaymentReturnedReason;
  }
) {
  const { id } = await tx.retreatRefund.create({
    data: {
      bookingId: input.booking.id,
      amountPence: input.amountPence,
      currency: input.booking.currency,
      status: RetreatRefundStatus.pending,
      stripeRefundIdsJson: { paymentIntentId: input.paymentIntentId, reason: input.reason },
    },
  });
  return id;
}

/** How far the return of a gift's payment has got. Only for a gift that was never bought. */
export function giftReturnStatus(gift: {
  status: GiftPurchaseStatus;
  stripeRefundId: string | null;
  refundedAmountPence: number;
}): RetreatRefundStatus | null {
  if (gift.status === GiftPurchaseStatus.refunded) return "succeeded";
  if (gift.status !== GiftPurchaseStatus.cancelled) return null;
  if (!gift.stripeRefundId) return "pending";
  return gift.refundedAmountPence > 0 ? "processing" : "failed";
}

async function loadReturn(tx: Prisma.TransactionClient, reference: ReturnReference) {
  if ("retreatRefundId" in reference) {
    const row = await tx.retreatRefund.findUnique({
      where: { id: reference.retreatRefundId },
      include: { booking: { include: { retreatDate: true } } },
    });
    if (!row || row.cancellationRequestId) return null;
    return {
      row,
      status: row.status,
      amountPence: row.amountPence,
      currency: row.currency,
      to: row.booking.purchaserEmail,
      firstName: row.booking.purchaserFirstName,
      retreatDate: row.booking.retreatDate,
      about: { bookingId: row.bookingId } as Record<string, string>,
    };
  }
  const gift = await tx.giftPurchase.findUnique({
    where: { id: reference.giftPurchaseId },
    include: { retreatDate: true },
  });
  if (!gift?.retreatDate || gift.purchasedAt) return null;
  const status = giftReturnStatus(gift);
  if (!status) return null;
  return {
    row: null,
    status,
    amountPence: gift.refundedAmountPence || gift.totalPaidPence,
    currency: gift.currency,
    to: gift.purchaserEmail,
    firstName: gift.purchaserFirstName,
    retreatDate: gift.retreatDate,
    about: { giftPurchaseId: gift.id } as Record<string, string>,
  };
}
type LoadedReturn = NonNullable<Awaited<ReturnType<typeof loadReturn>>>;

/** Asks Stripe for the refund. Safe to repeat. A failed request throws, so Stripe tells us again. */
export async function returnUnappliedPayment(input: {
  reference: ReturnReference;
  reason: PaymentReturnedReason;
  paymentIntentId: string;
}) {
  const { reference, reason, paymentIntentId } = input;
  const current = await loadReturn(db, reference);
  if (current?.status !== "pending") return;

  const stripe = getStripeClient();
  let refund: RefundResult;
  try {
    refund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        metadata: { kind: KIND, reason, ...current.about, ...reference },
      },
      { idempotencyKey: `retreat-unapplied-${paymentIntentId}` }
    );
  } catch (error) {
    if ((error as { code?: string }).code !== "charge_already_refunded") throw error;
    // Someone refunded it by hand. Use that refund's own progress.
    [refund] = (await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 1 })).data;
    if (!refund) throw error;
  }
  await applyRefundResult(reference, reason, refund);
}

/** Records Stripe's later news about a returned payment. */
export async function processUnappliedRefundUpdated(refund: Stripe.Refund) {
  const { kind, reason, retreatRefundId, giftPurchaseId } = refund.metadata ?? {};
  const match =
    kind === KIND
      ? {
          reference: retreatRefundId ? { retreatRefundId } : { giftPurchaseId },
          reason: reason as PaymentReturnedReason,
        }
      : await findSavedRefund(refund);
  if (!match) return false;
  await applyRefundResult(match.reference, match.reason, refund);
  return true;
}

/** A refund started by hand in Stripe has none of our metadata, only the ID we saved for it. */
async function findSavedRefund(refund: Stripe.Refund) {
  const paymentIntentId =
    typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
  const row = await db.retreatRefund.findFirst({
    where: {
      cancellationRequestId: null,
      stripeRefundIdsJson: { path: ["refundId"], equals: refund.id },
    },
  });
  const gift = row
    ? null
    : await db.giftPurchase.findFirst({
        where: { stripeRefundId: refund.id, purchasedAt: null },
        include: { retreatDate: true },
      });
  const saved = row
    ? {
        ...(row.stripeRefundIdsJson as { paymentIntentId: string; reason: PaymentReturnedReason }),
        reference: { retreatRefundId: row.id },
        amountPence: row.amountPence,
        currency: row.currency,
      }
    : gift?.retreatDate
      ? {
          paymentIntentId: gift.stripePaymentIntentId,
          reason: giftReturnReason(gift.retreatDate),
          reference: { giftPurchaseId: gift.id },
          // A failed refund has no amount left to compare, and nothing further to record.
          amountPence: gift.refundedAmountPence || refund.amount,
          currency: gift.currency,
        }
      : null;
  if (!saved) return null;
  if (
    saved.paymentIntentId !== paymentIntentId ||
    saved.amountPence !== refund.amount ||
    saved.currency.toLowerCase() !== refund.currency.toLowerCase()
  ) {
    console.error("A refund update does not match the payment it was saved for", {
      refundId: refund.id,
      ...saved.reference,
    });
    return null;
  }
  return { reference: saved.reference as ReturnReference, reason: saved.reason };
}

/** A gift does not store why it was returned, but the date still shows it. */
export const giftReturnReason = (date: { status: string }): PaymentReturnedReason =>
  date.status === "cancelled" ? "cancelled" : "unavailable";

// Notices can repeat or arrive out of order, and a refund can still fail after it succeeded.
const EARLIER: Record<"processing" | "succeeded" | "failed", RetreatRefundStatus[]> = {
  processing: ["pending"],
  succeeded: ["pending", "processing"],
  failed: ["pending", "processing", "succeeded"],
};

async function applyRefundResult(
  reference: ReturnReference,
  reason: PaymentReturnedReason,
  refund: RefundResult
) {
  const status =
    refund.status === "succeeded"
      ? "succeeded"
      : refund.status === "failed" || refund.status === "canceled"
        ? "failed"
        : "processing";
  const before = await db.$transaction(async (tx) => {
    const key = `retreat-return:${Object.values(reference)[0]}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key})) IS NULL AS "acquired"`;
    const current = await loadReturn(tx, reference);
    if (!current || !EARLIER[status].includes(current.status)) return null;
    const amountPence = refund.amount ?? current.amountPence;
    const completedAt = status === "succeeded" ? new Date() : null;
    if (current.row) {
      const { row } = current;
      await tx.retreatRefund.update({
        where: { id: row.id },
        data: {
          status,
          completedAt,
          failureReason:
            status === "failed" ? refund.failure_reason || `Stripe refund ${refund.status}` : null,
          stripeRefundIdsJson: {
            ...(row.stripeRefundIdsJson as Prisma.JsonObject),
            refundId: refund.id,
          },
        },
      });
      // A booking that was never paid for shows whether its only payment has gone back.
      if (reason !== "duplicate" && !row.booking.depositPaidPence && !row.booking.balancePaidPence)
        await tx.retreatBooking.update({
          where: { id: row.bookingId },
          data: {
            paymentStatus:
              status === "succeeded" ? RetreatPaymentStatus.refunded : RetreatPaymentStatus.unpaid,
          },
        });
    } else {
      await tx.giftPurchase.update({
        where: { id: current.about.giftPurchaseId },
        data: {
          status:
            status === "succeeded" ? GiftPurchaseStatus.refunded : GiftPurchaseStatus.cancelled,
          stripeRefundId: refund.id,
          refundedAmountPence: status === "failed" ? 0 : amountPence,
          refundedAt: completedAt,
        },
      });
    }
    return { ...current, amountPence };
  });
  const isCard = refund.destination_details?.type === "card";
  if (refund.status === "requires_action") {
    await sendRefundActionEmails(reference, reason, refund, Boolean(before));
    return;
  }
  if (!before) return;
  if (status !== "failed") {
    await sendReturnEmails(before, reason, status === "succeeded" ? "refunded" : "processing", {
      isCard,
      refundId: refund.id,
    });
    return;
  }

  const event = before.retreatDate.retreatTitleSnapshot;
  const amount = formatPayment(before.amountPence, before.currency);
  await settle([
    sendReturnedCustomerEmail(before, reason, "failed"),
    sendRefundAlert(before, refund, {
      template: "retreat-refund-failed-admin",
      subject: `Action needed — ${amount} refund failed for ${event}`,
      heading: "A refund didn’t go through.",
      paragraphs: [
        `Stripe couldn’t complete the ${amount} refund for ${before.to}. Check refund ${refund.id} in Stripe and confirm whether the money has been returned before arranging another refund. Contact the customer with an update.`,
      ],
    }),
  ]);
}

const ACTION_ALERT = "retreat-refund-action-admin";

/** Some payment methods need the customer's bank details. Stripe can repeat this, so ask once. */
async function sendRefundActionEmails(
  reference: ReturnReference,
  reason: PaymentReturnedReason,
  refund: RefundResult,
  isFirstNews: boolean
) {
  const current = await loadReturn(db, reference);
  if (current?.status !== "processing") return;
  const asked = await db.emailDelivery.findFirst({
    where: { templateKey: ACTION_ALERT, metadataJson: { path: ["refundId"], equals: refund.id } },
    select: { id: true },
  });
  if (asked) return;
  // Only send the customer to Stripe's email if Stripe says it sent one.
  const emailed = Boolean(refund.next_action?.display_details?.email_sent);
  const event = current.retreatDate.retreatTitleSnapshot;
  const amount = formatPayment(current.amountPence, current.currency);
  await settle([
    ...(emailed || isFirstNews
      ? [sendReturnedCustomerEmail(current, reason, emailed ? "action" : "processing")]
      : []),
    sendRefundAlert(current, refund, {
      template: ACTION_ALERT,
      subject: `Action needed — ${amount} refund for ${event} is waiting for information`,
      heading: "A refund is waiting for information.",
      paragraphs: [
        `Stripe needs more information before it can refund ${amount} to ${current.to}. Check refund ${refund.id} in Stripe. ${
          emailed
            ? "Stripe has emailed the customer about it, and we’ve asked them to follow that email."
            : "Stripe hasn’t told us it contacted the customer, so please get in touch with them about what’s needed."
        }`,
      ],
    }),
  ]);
}

type Customer = Pick<LoadedReturn, "to" | "firstName" | "about"> & {
  retreatDate: Pick<LoadedReturn["retreatDate"], "id" | "retreatTitleSnapshot">;
};
type Payment = Customer & { amountPence: number; currency: string };

const isGift = (input: Customer) => "giftPurchaseId" in input.about;
const referenceDetail = (input: Customer): [string, string] => [
  isGift(input) ? "Gift reference" : "Booking reference",
  Object.values(input.about)[0],
];

export async function sendReturnEmails(
  input: Payment,
  reason: PaymentReturnedReason,
  state: "refunded" | "processing" | "free",
  refund?: { isCard: boolean; refundId: string }
) {
  const event = input.retreatDate.retreatTitleSnapshot;
  const amount = formatPayment(input.amountPence, input.currency);
  const heading = {
    refunded: "Payment refunded automatically",
    processing: "Refund started automatically",
    free: "Free order not confirmed",
  }[state];
  const why = {
    unavailable: "The place was no longer available.",
    cancelled: `The ${isGift(input) ? "gift" : "booking"} had already been cancelled.`,
    duplicate: "This amount had already been paid. The booking is still confirmed.",
  }[reason];
  await settle([
    sendReturnedCustomerEmail(input, reason, state, refund?.isCard),
    sendAdminEmail(input, {
      template: "retreat-payment-returned-admin",
      subject: `${heading}: ${event}`,
      heading: `${heading}.`,
      paragraphs: [why, "We’ve emailed the customer. There’s nothing you need to do."],
      details: [
        ["Customer", input.to],
        ["Amount", amount],
        referenceDetail(input),
        ...(refund ? [["Stripe refund", refund.refundId] as [string, string]] : []),
      ],
    }),
  ]);
}

export async function sendPaymentFailedEmail(input: Customer, isBalance: boolean) {
  await settle([
    sendCustomerEmail(
      input,
      paymentFailedCopy(
        input.retreatDate.retreatTitleSnapshot,
        isBalance ? "balance" : isGift(input) ? "gift" : "booking"
      ),
      "retreat-payment-failed"
    ),
  ]);
}

function sendReturnedCustomerEmail(
  input: Payment,
  reason: PaymentReturnedReason,
  state: PaymentReturnedState,
  isCard = false
) {
  const copy = paymentReturnedCopy({
    reason,
    state,
    isCard,
    event: input.retreatDate.retreatTitleSnapshot,
    amount: formatPayment(input.amountPence, input.currency),
    isGift: isGift(input),
  });
  return sendCustomerEmail(input, copy, "retreat-payment-returned");
}

function sendCustomerEmail(
  input: Customer,
  { subject, ...copy }: ReturnType<typeof paymentFailedCopy>,
  template: string
) {
  const content = { firstName: input.firstName, ...copy };
  return sendPostmarkReactEmail({
    to: input.to,
    subject: `${input.retreatDate.retreatTitleSnapshot}: ${subject[0].toLowerCase()}${subject.slice(1)}`,
    react: RetreatPaymentReturnedEmail(content),
    textBody: paymentReturnedText(content),
    tag: template,
    templateKey: template,
    metadata: { ...input.about, retreatDateId: input.retreatDate.id },
    dispatchMode: "immediate_best_effort",
  });
}

type AdminEmail = Omit<RetreatPaymentReturnedEmailProps, "firstName"> & {
  template: string;
  subject: string;
};

function sendRefundAlert(input: Payment, refund: RefundResult, email: AdminEmail) {
  return sendAdminEmail(
    input,
    {
      ...email,
      details: [
        referenceDetail(input),
        ["Stripe refund", refund.id],
        ["Amount", formatPayment(input.amountPence, input.currency)],
        ["Stripe’s reason", refund.failure_reason || refund.status || "Not given"],
      ],
    },
    { refundId: refund.id }
  );
}

function sendAdminEmail(
  input: Customer,
  { template, subject, ...copy }: AdminEmail,
  metadata: Record<string, string> = {}
) {
  const content = { firstName: "Shruti", ...copy };
  return sendRetreatOperationalEmail({
    subject,
    react: RetreatPaymentReturnedEmail(content),
    textBody: paymentReturnedText(content),
    tag: template,
    templateKey: template,
    metadata: { ...input.about, retreatDateId: input.retreatDate.id, ...metadata },
    dispatchMode: "immediate_best_effort",
  });
}

async function settle(emails: Promise<unknown>[]) {
  for (const result of await Promise.allSettled(emails))
    if (result.status === "rejected")
      console.error("Failed to send a payment email", result.reason);
}
