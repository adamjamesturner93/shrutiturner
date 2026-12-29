import "server-only";
import { initialPurchase } from "@/lib/analytics/purchase";
import type { Purchase } from "@/lib/analytics/contracts";
import type { RetreatRefundStatus } from "@prisma/client";

import { getStripeClient } from "@/lib/billing/stripe-client";
import { db } from "@/lib/db";
import type { PaymentReturnedReason, PaymentReturnedState } from "@/lib/retreats/payment-copy";
import {
  findBookingReturn,
  giftReturnReason,
  giftReturnStatus,
} from "@/lib/retreats/unapplied-payment";

/**
 * Where the first payment has got to. Only "confirmed" means there is a place.
 *   awaiting_payment  the bank has not finished
 *   checking          paid or free, but the website has not yet given it a place
 *   not_confirmed     it arrived too late, or the booking has since been cancelled
 */
export type CheckoutOutcome =
  "awaiting_payment" | "checking" | "payment_failed" | "not_confirmed" | "confirmed";
/** Null when the booking was confirmed first and cancelled later, with its own emails. */
type Returned = { reason: PaymentReturnedReason; refund: PaymentReturnedState } | null;

export type RetreatCheckoutSuccessState = {
  analyticsPurchase?: Purchase | null;
  kind: "booking" | "gift";
  title: string;
  eventSlug: string;
  firstName: string;
  email: string;
  bookingId: string | null;
  isOnline: boolean;
  outcome: CheckoutOutcome;
  returned: Returned;
  guestCount: number;
  paidNowPence: number;
  currency: string;
  balancePence: number;
  balanceDueAt: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  roomLabel: string | null;
  deliveryTarget?: string;
  /** How a pair's second guest receives their invitation. Not set for gifts. */
  invitationDelivery?: "recipient" | "buyer";
  secondGuestName?: string;
};

export async function getRetreatCheckoutSuccessState(
  sessionId: string
): Promise<RetreatCheckoutSuccessState> {
  if (!sessionId.startsWith("cs_")) throw new Error("INVALID_SESSION");
  const session = await getStripeClient().checkout.sessions.retrieve(sessionId);
  const paymentComplete =
    session.payment_status === "paid" ||
    (session.status === "complete" && session.payment_status === "no_payment_required");
  const isFree = paymentComplete && session.amount_total === 0;
  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;
  const waiting = paymentComplete ? "checking" : "awaiting_payment";
  const kind = session.metadata?.kind;

  if (kind === "retreat_gift" && session.metadata?.giftPurchaseId) {
    const gift = await db.giftPurchase.findUnique({
      where: { id: session.metadata.giftPurchaseId },
      include: { retreatDate: true, retreatRoomOption: true },
    });
    if (!gift?.retreatDate || gift.stripeCheckoutSessionId !== session.id) {
      throw new Error("INVALID_SESSION");
    }
    const accepted = Boolean(gift.purchasedAt);
    const closed = ["cancelled", "refunded"].includes(gift.status);
    const status = giftReturnStatus(gift);
    const returned: Returned =
      closed && !accepted && paymentComplete && (isFree || gift.stripePaymentIntentId)
        ? {
            reason: giftReturnReason(gift.retreatDate),
            refund: isFree ? "free" : refundState(status),
          }
        : null;
    return {
      returned,
      outcome: accepted
        ? closed
          ? "not_confirmed"
          : "confirmed"
        : returned
          ? "not_confirmed"
          : closed && !paymentComplete
            ? "payment_failed"
            : waiting,
      analyticsPurchase: initialPurchase({
        sessionId: session.id,
        expectedSessionId: gift.stripeCheckoutSessionId,
        status: session.status,
        paymentStatus: session.payment_status,
        amount: session.amount_total,
        currency: session.currency,
        kind,
        slug: gift.retreatDate.retreatSlug,
        eventKind: gift.retreatDate.eventKind,
        outstandingPence: 0,
        accepted: accepted && !closed,
      }),
      kind: "gift",
      title: gift.retreatDate.retreatTitleSnapshot,
      eventSlug: gift.retreatDate.retreatSlug,
      firstName: gift.purchaserFirstName,
      email: gift.purchaserEmail,
      bookingId: null,
      isOnline: gift.retreatDate.retreatType === "online",
      guestCount: gift.retreatGuestCount || 1,
      paidNowPence: session.amount_total ?? gift.totalPaidPence,
      currency: gift.currency,
      balancePence: 0,
      balanceDueAt: null,
      startsAt: gift.retreatDate.startsAt.toISOString(),
      endsAt: gift.retreatDate.endsAt.toISOString(),
      timezone: gift.retreatDate.timezone,
      roomLabel: gift.retreatRoomOption?.label || null,
      deliveryTarget: gift.deliveryTarget,
    };
  }

  if (kind === "retreat_instalment" && session.metadata?.bookingId) {
    const booking = await db.retreatBooking.findUnique({
      where: { id: session.metadata.bookingId },
      include: { retreatDate: true },
    });
    if (!booking || booking.stripeDepositSessionId !== session.id) {
      throw new Error("INVALID_SESSION");
    }
    const closed = ["cancelled", "refunded"].includes(booking.bookingStatus);
    const wasPaid = booking.depositPaidPence + booking.balancePaidPence > 0;
    const accepted = !closed && booking.bookingStatus !== "pending";
    const saved =
      closed && !wasPaid && paymentIntentId
        ? await findBookingReturn(db, booking.id, paymentIntentId)
        : null;
    const returned: Returned = saved
      ? { reason: saved.reason, refund: refundState(saved.status) }
      : closed && !wasPaid && isFree
        ? {
            reason: booking.retreatDate.status === "cancelled" ? "cancelled" : "unavailable",
            refund: "free",
          }
        : null;
    return {
      returned,
      outcome: accepted
        ? "confirmed"
        : returned || (closed && wasPaid)
          ? "not_confirmed"
          : booking.paymentStatus === "failed"
            ? "payment_failed"
            : waiting,
      analyticsPurchase: initialPurchase({
        sessionId: session.id,
        expectedSessionId: booking.stripeDepositSessionId,
        status: session.status,
        paymentStatus: session.payment_status,
        amount: session.amount_total,
        currency: session.currency,
        kind,
        sequence: session.metadata?.instalmentSequence,
        slug: booking.retreatDate.retreatSlug,
        eventKind: booking.retreatDate.eventKind,
        outstandingPence: booking.balanceAmountPence,
        accepted,
      }),
      kind: "booking",
      title: booking.retreatDate.retreatTitleSnapshot,
      eventSlug: booking.retreatDate.retreatSlug,
      firstName: booking.purchaserFirstName,
      email: booking.purchaserEmail,
      bookingId: booking.id,
      isOnline: booking.retreatDate.retreatType === "online",
      guestCount: booking.attendeeCount,
      paidNowPence: session.amount_total ?? booking.depositAmountPence,
      currency: booking.currency,
      balancePence: Math.max(0, booking.balanceAmountPence - booking.balancePaidPence),
      balanceDueAt: booking.balanceDueAt?.toISOString() || null,
      startsAt: booking.retreatDate.startsAt.toISOString(),
      endsAt: booking.retreatDate.endsAt.toISOString(),
      timezone: booking.retreatDate.timezone,
      roomLabel: booking.roomOptionLabelSnapshot,
      ...(booking.retreatDate.eventKind === "online_workshop" && booking.attendeeCount > 1
        ? {
            invitationDelivery:
              (booking.paymentPlanSnapshotJson as { invitationDelivery?: string } | null)
                ?.invitationDelivery === "buyer"
                ? ("buyer" as const)
                : ("recipient" as const),
            secondGuestName: booking.guestTwoFirstName || "your guest",
          }
        : {}),
    };
  }

  throw new Error("INVALID_SESSION");
}

function refundState(status: RetreatRefundStatus | null): PaymentReturnedState {
  if (status === "succeeded") return "refunded";
  return status === "failed" ? "failed" : "processing";
}
