import { calculatePercentageDeposit } from "@/lib/retreats/pricing";

// The published occurrence, independent of the venue's other retreats.
export const stirlingDateId = "a-weekend-to-unwind-move-rest-2027-06-11-1789812602545";
const ukDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });

export function stirlingTerms(date: { externalDateId: string; startsAt: Date }) {
  if (date.externalDateId !== stirlingDateId) return undefined;
  const deadline = new Date(ukDay.format(date.startsAt));
  deadline.setUTCDate(deadline.getUTCDate() - 90);
  const label = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    timeZone: "Europe/London",
  }).format(deadline);
  return {
    depositRefundThrough: ukDay.format(deadline),
    notice: `The 25% accommodation deposit is refundable if you cancel by the end of ${label} (UK time, 90 days before arrival). Shruti reviews other payments and later cancellations individually.`,
  };
}

export function stirlingRefund(
  terms: NonNullable<ReturnType<typeof stirlingTerms>>,
  requestedAt: Date,
  accommodationPence: number,
  actualPaidPence: number,
  alreadyRefundedPence: number
) {
  const eligible = ukDay.format(requestedAt) <= terms.depositRefundThrough;
  const deposit = calculatePercentageDeposit(accommodationPence, 2500);
  const minimum = eligible
    ? Math.min(actualPaidPence, Math.max(0, deposit - alreadyRefundedPence))
    : 0;
  return {
    ...terms,
    refundableAmountPence: minimum,
    manualReview: !eligible || actualPaidPence > minimum || alreadyRefundedPence > 0,
  };
}

export function needsRefundReview(request: { status: string; policySnapshotJson?: unknown }) {
  const policy = request.policySnapshotJson;
  return (
    request.status === "requested" &&
    typeof policy === "object" &&
    policy !== null &&
    "manualReview" in policy &&
    policy.manualReview === true
  );
}

export function reviewedRefund(amount: unknown, minimum: number, paid: number) {
  if (
    typeof amount !== "number" ||
    !Number.isSafeInteger(amount) ||
    amount < minimum ||
    amount > paid
  ) {
    throw new Error("INVALID_REVIEWED_REFUND");
  }
  return amount;
}

export function balanceDate(
  date: { externalDateId: string },
  bookingDue: Date | null,
  instalmentDue?: Date | null
) {
  // Older default instalments used the generic 56-day cutoff.
  return date.externalDateId === stirlingDateId && bookingDue
    ? bookingDue
    : (instalmentDue ?? bookingDue);
}
