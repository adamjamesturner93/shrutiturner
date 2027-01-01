import { lastDepositCheckout } from "@/lib/retreats/payment-window";
import { calculatePercentageDeposit } from "@/lib/retreats/pricing";

// The published occurrence, independent of the venue's other retreats.
export const stirlingDateId = "a-weekend-to-unwind-move-rest-2027-06-11-1789812602545";
const publishedBasisPoints = 2500;
// The one date for both the deposit refund and the remaining balance: the last moment of
// 8 March 2027 in the UK, which is on GMT. Bookings keep the date they were made with.
const deadline = new Date("2027-03-08T23:59:59.999Z");
const ukDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });
const ukLabel = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Europe/London" });
const reviewNotice = "Shruti reviews other payments and later cancellations individually.";
const ukTime = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeStyle: "short", hour12: true, timeZone: "Europe/London" })
    .format(date)
    .replace(/\s/g, "");

export function stirlingTerms(
  date: { externalDateId: string },
  basisPoints = publishedBasisPoints,
  now = new Date()
) {
  if (date.externalDateId !== stirlingDateId) return undefined;
  const terms = { ...depositTerms(ukDay.format(deadline), basisPoints), balanceDueAt: deadline };
  if (now <= lastDepositCheckout(deadline))
    return { ...terms, fullPaymentOnly: false, late: false };
  // In the last half hour a deposit payment page could outlive the deadline, and the balance would
  // be due the same evening. The deposit part of a full payment is still refundable until then.
  if (now <= deadline)
    return {
      ...terms,
      deadlines: terms.paidInFullNotice,
      notice: terms.paidInFullNotice,
      fullPaymentOnly: true,
      late: false,
    };
  const notice = lateNotice(terms.refundDeadline);
  return {
    ...terms,
    deadlines: latePanel,
    notice,
    paidInFullNotice: notice,
    fullPaymentOnly: true,
    late: true,
  };
}

// The booking panel only. The policy and confirmation keep the exact date below.
const latePanel =
  "As we’re now closer to the retreat, full payment is due when you book. If you need to cancel, please get in touch and I’ll review your booking individually.";

// Both deadlines have already passed for anyone booking from the next day.
const lateNotice = (refundDeadline: string) =>
  `Full payment is due when you book because the deposit deadline, ${refundDeadline}, has passed. Shruti reviews cancellations individually.`;

function depositTerms(depositRefundThrough: string, basisPoints: number) {
  const refundDeadline = ukLabel.format(new Date(depositRefundThrough));
  const percentage = `${basisPoints / 100}%`;
  const deadlines = `Your ${percentage} accommodation deposit is refundable up to and including ${refundDeadline}, which is also when your remaining balance is due.`;
  return {
    depositRefundThrough,
    basisPoints,
    refundDeadline,
    percentage,
    deadlines,
    notice: `${deadlines} Both deadlines are 11:59pm UK time. ${reviewNotice}`,
    // Nothing remains to be paid, and only the deposit portion is promised back.
    paidInFullNotice: `The ${percentage} accommodation deposit within your payment is refundable up to and including ${refundDeadline} (until 11:59pm UK time). ${reviewNotice}`,
  };
}

export const publishedStirlingTerms = stirlingTerms(
  { externalDateId: stirlingDateId },
  publishedBasisPoints,
  new Date(0)
)!;

const depositsClose = ukTime(new Date(lastDepositCheckout(deadline).getTime() + 1));
/** The refund policy's own section for this retreat. */
export const stirlingPolicy = `To book with a ${publishedStirlingTerms.percentage} accommodation deposit, start your payment before ${depositsClose} UK time on ${publishedStirlingTerms.refundDeadline}. From ${depositsClose}, new bookings must be paid in full.

If you’ve paid a deposit, your remaining balance is due by ${ukTime(deadline)} UK time that evening. You can request a refund of the deposit up to the same time. If you’ve paid in full or bought a gift, this applies to the ${publishedStirlingTerms.percentage} deposit included in your payment.

Shruti reviews other payments and later cancellations individually. The standard charges below don’t apply automatically to this retreat. Earlier bookings and gifts keep the dates and terms in their original confirmation.`;

export function stirlingPaymentCopy(terms: ReturnType<typeof stirlingTerms>) {
  if (!terms) return;
  const { balanceDueAt, fullPaymentOnly, late, ...copy } = terms;
  const balanceDeadline = ukLabel.format(balanceDueAt);
  return {
    ...copy,
    balanceDeadline,
    // The late text already says that full payment is due.
    choice: late
      ? null
      : fullPaymentOnly
        ? "Pay in full when you book."
        : `Secure your place with a ${terms.percentage} deposit or pay in full when you book.`,
    depositOption: `Reserve your place today and pay the remaining balance by ${ukTime(balanceDueAt)} UK time on ${balanceDeadline}. Start a deposit payment before ${depositsClose} that evening.`,
    payInFullOption: "Pay the full amount today, with no remaining balance.",
  };
}

export const registrationInstructions =
  "To complete your guest details, use the button in this email to sign in to My Studio. If you’re booking for two, check your second guest’s email address in My Studio and send their invitation if needed. Each guest completes their own details privately.";

export function bookedStirlingTerms(booking: {
  giftPurchaseId?: string | null;
  paymentStatus?: string;
  retreatDate: { externalDateId: string };
  refundPolicySnapshotJson?: unknown;
}) {
  if (booking.retreatDate.externalDateId !== stirlingDateId) return;
  const snapshot = booking.refundPolicySnapshotJson;
  if (
    !snapshot ||
    typeof snapshot !== "object" ||
    (booking.giftPurchaseId &&
      !(
        "giftTermsVersion" in snapshot && [1, 2, 3].includes(snapshot.giftTermsVersion as number)
      )) ||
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
  // Agreements made before the paid-in-full wording existed keep the text they were given.
  const notice =
    booking.paymentStatus === "paid_in_full" &&
    "paidInFullNotice" in snapshot &&
    typeof snapshot.paidInFullNotice === "string"
      ? snapshot.paidInFullNotice
      : snapshot.notice;
  return {
    depositRefundThrough: snapshot.depositRefundThrough,
    notice,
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
  const prefix = terms
    ? `S${terms.late ? 3 : 2}-${terms.depositRefundThrough}-${terms.basisPoints}-`
    : "";
  return `GIFT-RT-${prefix}${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export function stirlingGiftTerms(code: string, date?: { externalDateId: string } | null) {
  if (date?.externalDateId !== stirlingDateId) return;
  const match = /^GIFT-RT-S([123])-(\d{4}-\d{2}-\d{2})-(\d+)-[A-F0-9]{8}$/.exec(code);
  if (!match) return;
  const [, version, depositRefundThrough, rate] = match;
  const basisPoints = Number(rate);
  if (version === "1") return firstGiftTerms(depositRefundThrough, basisPoints);
  const terms = depositTerms(depositRefundThrough, basisPoints);
  return {
    depositRefundThrough,
    basisPoints,
    refundDeadline: terms.refundDeadline,
    percentage: terms.percentage,
    // Version 3 gifts were bought after the deposit deadline.
    notice: version === "3" ? lateNotice(terms.refundDeadline) : terms.paidInFullNotice,
    giftTermsVersion: Number(version),
  };
}

// The wording agreed for gifts bought before the deposit and balance deadlines were aligned.
function firstGiftTerms(depositRefundThrough: string, basisPoints: number) {
  const refundDeadline = ukLabel.format(new Date(depositRefundThrough));
  const percentage = `${basisPoints / 100}%`;
  return {
    depositRefundThrough,
    basisPoints,
    refundDeadline,
    percentage,
    notice: `The ${percentage} accommodation deposit is refundable if you cancel by the end of ${refundDeadline} (UK time, 90 days before arrival). ${reviewNotice}`,
    giftTermsVersion: 1,
  };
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
