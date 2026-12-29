import "server-only";
import { initialPurchase } from "@/lib/analytics/purchase";
import type { Purchase } from "@/lib/analytics/contracts";

import { getStripeClient } from "@/lib/billing/stripe-client";
import { db } from "@/lib/db";

export type RetreatCheckoutSuccessState = {
  analyticsPurchase?: Purchase | null;
  kind: "booking" | "gift";
  title: string;
  firstName: string;
  email: string;
  bookingId: string | null;
  isOnline: boolean;
  paymentComplete: boolean;
  /** The place had gone by the time this payment arrived, so it was returned. */
  returned: boolean;
  /** Payment has reached Stripe, but the website has not yet given it a place. */
  checking: boolean;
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
    const returned = ["cancelled", "refunded"].includes(gift.status) && !accepted;
    return {
      returned,
      checking: paymentComplete && !accepted && !returned,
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
        accepted: accepted && !["cancelled", "refunded"].includes(gift.status),
      }),
      kind: "gift",
      title: gift.retreatDate.retreatTitleSnapshot,
      firstName: gift.purchaserFirstName,
      email: gift.purchaserEmail,
      bookingId: null,
      isOnline: gift.retreatDate.retreatType === "online",
      paymentComplete,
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
    const returned = closed && booking.depositPaidPence + booking.balancePaidPence === 0;
    const accepted = !closed && booking.bookingStatus !== "pending";
    return {
      returned,
      checking: paymentComplete && !accepted && !closed,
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
      firstName: booking.purchaserFirstName,
      email: booking.purchaserEmail,
      bookingId: booking.id,
      isOnline: booking.retreatDate.retreatType === "online",
      paymentComplete,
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
