import { calculatePercentageDeposit } from "@/lib/retreats/pricing";

// The published occurrence, independent of the venue's other retreats.
const arrival = "2027-06-11";
export const stirlingDateId = `a-weekend-to-unwind-move-rest-${arrival}-1789812602545`;
const publishedBasisPoints = 2500;
const refundDays = 90;
const ukDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });
const ukLabel = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Europe/London" });

export function stirlingTerms(
  date: { externalDateId: string; startsAt: Date },
  basisPoints = publishedBasisPoints
) {
  if (date.externalDateId !== stirlingDateId) return undefined;
  const deadline = new Date(ukDay.format(date.startsAt));
  deadline.setUTCDate(deadline.getUTCDate() - refundDays);
  return depositTerms(ukDay.format(deadline), basisPoints);
}

function depositTerms(depositRefundThrough: string, basisPoints: number) {
  const refundDeadline = ukLabel.format(new Date(depositRefundThrough));
  const percentage = `${basisPoints / 100}%`;
  return {
    depositRefundThrough,
    basisPoints,
    refundDeadline,
    percentage,
    notice: `The ${percentage} accommodation deposit is refundable if you cancel by the end of ${refundDeadline} (UK time, ${refundDays} days before arrival). Shruti reviews other payments and later cancellations individually.`,
  };
}

export const publishedStirlingTerms = stirlingTerms({
  externalDateId: stirlingDateId,
  startsAt: new Date(arrival),
})!;

export function stirlingPaymentCopy(
  terms: ReturnType<typeof stirlingTerms>,
  balanceDueAt: Date | null
) {
  if (!terms || !balanceDueAt) return;
  const balanceDeadline = ukLabel.format(balanceDueAt);
  return {
    ...terms,
    balanceDeadline,
    choice: `Secure your place with a ${terms.percentage} deposit or pay in full when you book.`,
    deadlines: `Your deposit is refundable until ${terms.refundDeadline}. Your remaining balance is due by ${balanceDeadline}.`,
    depositOption: `Reserve your place today and pay the remaining balance by ${balanceDeadline}.`,
  };
}

export const registrationInstructions =
  "To complete your guest details, open the separate registration email and follow your personal link to sign in to My Studio. If you’re booking for two, check your second guest’s email address in My Studio and send their invitation if needed. Each guest completes their own details privately.";

export function bookedStirlingTerms(booking: {
  giftPurchaseId?: string | null;
  retreatDate: { externalDateId: string; startsAt: Date };
  refundPolicySnapshotJson?: unknown;
}) {
  if (booking.retreatDate.externalDateId !== stirlingDateId) return;
  const snapshot = booking.refundPolicySnapshotJson;
  if (
    !snapshot ||
    typeof snapshot !== "object" ||
    (booking.giftPurchaseId &&
      !("giftTermsVersion" in snapshot && snapshot.giftTermsVersion === 1)) ||
    !("depositRefundThrough" in snapshot) ||
    typeof snapshot.depositRefundThrough !== "string" ||
    !("notice" in snapshot) ||
    typeof snapshot.notice !== "string"
  )
    return;
  // Earlier Stirling snapshots recorded the agreed date and text but not the rate.
  const basisPoints =
    "basisPoints" in snapshot && typeof snapshot.basisPoints === "number"
      ? snapshot.basisPoints
      : publishedBasisPoints;
  return {
    depositRefundThrough: snapshot.depositRefundThrough,
    notice: snapshot.notice,
    basisPoints,
  };
}

export function stirlingRefund(
  terms: NonNullable<ReturnType<typeof bookedStirlingTerms>>,
  requestedAt: Date,
  accommodationPence: number,
  actualPaidPence: number,
  alreadyRefundedPence: number
) {
  const eligible = ukDay.format(requestedAt) <= terms.depositRefundThrough;
  const deposit = calculatePercentageDeposit(accommodationPence, terms.basisPoints);
  const minimum = eligible
    ? Math.min(actualPaidPence, Math.max(0, deposit - alreadyRefundedPence))
    : 0;
  return {
    depositRefundThrough: terms.depositRefundThrough,
    basisPoints: terms.basisPoints,
    notice: terms.notice,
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

// GiftPurchase has no policy snapshot column. Keep the public deadline and rate
// in a versioned prefix on newly issued codes. Read only the stored code, never
// a submitted code, and copy the terms onto the booking when the gift is claimed.
export function retreatGiftCode(terms: ReturnType<typeof stirlingTerms>) {
  const prefix = terms ? `S1-${terms.depositRefundThrough}-${terms.basisPoints}-` : "";
  return `GIFT-RT-${prefix}${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export function stirlingGiftTerms(code: string, date?: { externalDateId: string } | null) {
  if (date?.externalDateId !== stirlingDateId) return;
  const match = /^GIFT-RT-S1-(\d{4}-\d{2}-\d{2})-(\d+)-[A-F0-9]{8}$/.exec(code);
  if (!match) return;
  return { ...depositTerms(match[1], Number(match[2])), giftTermsVersion: 1 };
}

export function stirlingGiftRefund(
  gift: { code: string; totalPaidPence: number; refundedAmountPence: number },
  date: { externalDateId: string } | null,
  requestedAt: Date
) {
  const terms = stirlingGiftTerms(gift.code, date);
  if (!terms) return;
  return stirlingRefund(
    terms,
    requestedAt,
    gift.totalPaidPence,
    Math.max(0, gift.totalPaidPence - gift.refundedAmountPence),
    gift.refundedAmountPence
  );
}
