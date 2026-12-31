import "server-only";
import { getStripeClient } from "@/lib/billing/stripe-client";
import { db } from "@/lib/db";
import { releaseUnpaidBooking, releaseUnpaidGift } from "@/lib/retreats/service";

/**
 * Gives a place back when the buyer returns from Stripe without paying. `hold` comes from the
 * return address and is `<booking or gift ID>.<token>`; the same token is kept on the Stripe page.
 * The page is closed first, so nobody can pay for a place that has been given back.
 */
export async function releaseCancelledCheckout(hold: string) {
  const [id, token] = hold.split(".");
  if (!id || !token) return false;

  const booking = await db.retreatBooking.findUnique({
    where: { id },
    select: { bookingStatus: true, stripeDepositSessionId: true },
  });
  const gift = booking
    ? null
    : await db.giftPurchase.findUnique({
        where: { id },
        select: { status: true, stripeCheckoutSessionId: true },
      });
  const sessionId =
    booking?.bookingStatus === "pending"
      ? booking.stripeDepositSessionId
      : gift?.status === "pending_payment"
        ? gift.stripeCheckoutSessionId
        : null;
  if (!sessionId) return false;

  const { sessions } = getStripeClient().checkout;
  const session = await sessions.retrieve(sessionId);
  if (session.metadata?.holdToken !== token) return false;
  // Stripe refuses to close a page that has just been paid. The place then stays held.
  if (session.status === "open") await sessions.expire(sessionId);
  else if (session.status !== "expired") return false;

  return booking ? releaseUnpaidBooking(id) : releaseUnpaidGift(id);
}
