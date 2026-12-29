import "server-only";
import {
  GiftPurchaseStatus,
  RetreatPaymentStatus,
  RetreatRefundStatus,
  type Prisma,
} from "@prisma/client";
import type Stripe from "stripe";
import RetreatPaymentReturnedEmail, {
  paymentFailedCopy,
  paymentReturnedCopy,
  type PaymentReturnedReason,
  type PaymentReturnedState,
} from "@/emails/retreat-payment-returned";
import { getStripeClient } from "@/lib/billing/stripe-client";
import { db } from "@/lib/db";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";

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
type RefundResult = Pick<Stripe.Refund, "id" | "status" | "amount" | "failure_reason">;

/** The earlier return of this payment, if there is one. Call with the date locked. */
export async function findBookingReturn(
  tx: Prisma.TransactionClient,
  bookingId: string,
  paymentIntentId: string
) {
  const returns = await tx.retreatRefund.findMany({
    where: { bookingId, cancellationRequestId: null },
  });
  for (const { id, stripeRefundIdsJson: details } of returns)
    if (
      details &&
      typeof details === "object" &&
      "paymentIntentId" in details &&
      details.paymentIntentId === paymentIntentId
    )
      return { id, reason: details.reason as PaymentReturnedReason };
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
  const status: RetreatRefundStatus | null =
    gift.status === GiftPurchaseStatus.refunded
      ? "succeeded"
      : gift.status !== GiftPurchaseStatus.cancelled
        ? null
        : !gift.stripeRefundId
          ? "pending"
          : gift.refundedAmountPence > 0
            ? "processing"
            : "failed";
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
  if (kind !== KIND) return false;
  await applyRefundResult(
    retreatRefundId ? { retreatRefundId } : { giftPurchaseId },
    reason as PaymentReturnedReason,
    refund
  );
  return true;
}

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
  if (!before) return;

  if (status !== "failed") {
    await sendReturnEmails(before, reason, status === "succeeded" ? "refunded" : "processing");
    return;
  }
  // The customer still needs to know their booking isn't confirmed, but not that it is refunded.
  if (before.status === "pending") await sendReturnEmails(before, reason, "processing");
  const event = before.retreatDate.retreatTitleSnapshot;
  const amount = formatAmount(before);
  const body = `Stripe could not refund ${amount} to ${before.to} for ${event}. The customer has not had this money back.`;
  const next = `Find payment refund ${refund.id} in Stripe, then refund the customer another way and let them know.`;
  await settle([
    sendRetreatOperationalEmail({
      subject: `Action needed: a refund failed for ${event}`,
      react: RetreatPaymentReturnedEmail({
        firstName: "Shruti",
        heading: "A refund didn’t go through.",
        body,
        next,
      }),
      textBody: `${body}\n${next}`,
      tag: "retreat-refund-failed-admin",
      templateKey: "retreat-refund-failed-admin",
      metadata: { ...before.about, retreatDateId: before.retreatDate.id },
      dispatchMode: "immediate_best_effort",
    }),
  ]);
}

type Customer = Pick<LoadedReturn, "to" | "firstName" | "about"> & {
  retreatDate: Pick<LoadedReturn["retreatDate"], "id" | "retreatTitleSnapshot">;
};
const formatAmount = ({ amountPence, currency }: { amountPence: number; currency: string }) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(amountPence / 100);

export async function sendReturnEmails(
  input: Customer & { amountPence: number; currency: string },
  reason: PaymentReturnedReason,
  state: PaymentReturnedState
) {
  const event = input.retreatDate.retreatTitleSnapshot;
  const amount = formatAmount(input);
  const copy = paymentReturnedCopy(reason, event, amount, state);
  const [subject, adminSubject] = {
    refunded: ["your payment has been refunded", "Payment refunded automatically"],
    processing: ["we’re refunding your payment", "Refund started automatically"],
    free: ["your booking isn’t confirmed", "Free order not confirmed"],
  }[state];
  await settle([
    sendCustomerEmail(input, `${event}: ${subject}`, copy, "retreat-payment-returned"),
    sendRetreatOperationalEmail({
      subject: `${adminSubject}: ${event}`,
      react: RetreatPaymentReturnedEmail({ firstName: "Shruti", ...copy }),
      textBody: `${copy.heading}\nCustomer: ${input.to}\nAmount: ${amount}\nReason: ${reason}\nReference: ${Object.values(input.about)[0]}`,
      tag: "retreat-payment-returned-admin",
      templateKey: "retreat-payment-returned-admin",
      metadata: { ...input.about, retreatDateId: input.retreatDate.id },
      dispatchMode: "immediate_best_effort",
    }),
  ]);
}

export async function sendPaymentFailedEmail(input: Customer, balance: boolean) {
  const event = input.retreatDate.retreatTitleSnapshot;
  await settle([
    sendCustomerEmail(
      input,
      `${event}: your payment didn’t go through`,
      paymentFailedCopy(event, balance),
      "retreat-payment-failed"
    ),
  ]);
}

function sendCustomerEmail(
  input: Customer,
  subject: string,
  copy: ReturnType<typeof paymentFailedCopy>,
  template: string
) {
  return sendPostmarkReactEmail({
    to: input.to,
    subject,
    react: RetreatPaymentReturnedEmail({ firstName: input.firstName, ...copy }),
    textBody: `Hi ${input.firstName},\n\n${copy.heading}\n\n${copy.body}\n\n${copy.next}`,
    tag: template,
    templateKey: template,
    metadata: { ...input.about, retreatDateId: input.retreatDate.id },
    dispatchMode: "immediate_best_effort",
  });
}

async function settle(emails: Promise<unknown>[]) {
  for (const result of await Promise.allSettled(emails))
    if (result.status === "rejected")
      console.error("Failed to send a payment email", result.reason);
}
