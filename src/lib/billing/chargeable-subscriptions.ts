import "server-only";
import { db } from "@/lib/db";

const ENDED_IN_STRIPE = ["canceled", "incomplete_expired"];
const OWES_MONEY_IN_STRIPE = ["past_due", "unpaid", "incomplete"];

/**
 * Whether the person's coaching subscription could still take a payment. One that is set to end
 * counts only if something is unpaid, or if it ends after another payment is due.
 */
export async function hasChargeableSubscription(userId: string): Promise<boolean> {
  const coaching = await db.coachingClientProfile.findUnique({
    where: { userId },
    select: { status: true, stripeSubscriptionId: true, subscriptionProjection: true },
  });

  const plan = coaching?.subscriptionProjection;
  // Stripe's details may not have reached us yet, so assume it can charge.
  if (!plan) return Boolean(coaching?.stripeSubscriptionId && coaching.status !== "completed");

  const endsWithThisPeriod =
    plan.cancelAtPeriodEnd ||
    Boolean(plan.cancelAt && plan.currentPeriodEnd && plan.cancelAt <= plan.currentPeriodEnd);
  return (
    !plan.endedAt &&
    !ENDED_IN_STRIPE.includes(plan.status) &&
    (!endsWithThisPeriod || OWES_MONEY_IN_STRIPE.includes(plan.status))
  );
}
