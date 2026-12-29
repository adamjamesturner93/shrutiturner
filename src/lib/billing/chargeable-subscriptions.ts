import "server-only";
import { MembershipDunningStatus, MembershipStatus } from "@prisma/client";
import { db } from "@/lib/db";

export type ChargeableSubscription = "membership" | "coaching";

const ENDED_IN_STRIPE = ["canceled", "incomplete_expired"];
const OWES_MONEY_IN_STRIPE = ["past_due", "unpaid", "incomplete"];

/**
 * The person's subscriptions that could still take a payment. One that is set to end counts only
 * if something is unpaid, or if it ends after another payment is due.
 */
export async function getChargeableSubscriptions(
  userId: string
): Promise<ChargeableSubscription[]> {
  const [memberships, coaching] = await Promise.all([
    db.membershipSubscription.findMany({
      where: {
        userId,
        stripeSubscriptionId: { not: null },
        status: { notIn: [MembershipStatus.cancelled, MembershipStatus.expired] },
      },
      select: {
        status: true,
        cancelAtPeriodEnd: true,
        dunningCases: {
          where: {
            status: { in: [MembershipDunningStatus.open, MembershipDunningStatus.suspended] },
          },
          select: { id: true },
        },
      },
    }),
    db.coachingClientProfile.findUnique({
      where: { userId },
      select: { status: true, stripeSubscriptionId: true, subscriptionProjection: true },
    }),
  ]);

  const membershipDue = memberships.some(
    (item) =>
      !item.cancelAtPeriodEnd ||
      item.status === MembershipStatus.past_due ||
      item.dunningCases.length > 0
  );

  const plan = coaching?.subscriptionProjection;
  const endsWithThisPeriod =
    plan?.cancelAtPeriodEnd ||
    Boolean(plan?.cancelAt && plan.currentPeriodEnd && plan.cancelAt <= plan.currentPeriodEnd);
  const coachingDue = plan
    ? !plan.endedAt &&
      !ENDED_IN_STRIPE.includes(plan.status) &&
      (!endsWithThisPeriod || OWES_MONEY_IN_STRIPE.includes(plan.status))
    : // Stripe's details have not reached us yet, so assume it can charge.
      Boolean(coaching?.stripeSubscriptionId && coaching.status !== "completed");

  return [
    ...(membershipDue ? (["membership"] as const) : []),
    ...(coachingDue ? (["coaching"] as const) : []),
  ];
}
