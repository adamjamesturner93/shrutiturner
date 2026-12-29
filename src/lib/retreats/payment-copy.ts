// Wording for payments that could not be used, shared by the emails and the confirmation page.
// What happened to the booking and what is happening to the money are always separate sentences.

export type PaymentReturnedReason = "unavailable" | "cancelled" | "duplicate";
/**
 * "action" means Stripe has emailed the customer for something it needs, such as bank details.
 * A free ticket has nothing to refund.
 */
export type PaymentReturnedState = "refunded" | "processing" | "action" | "failed" | "free";

export const formatPayment = (amountPence: number, currency: string) =>
  new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    trailingZeroDisplay: "stripIfInteger",
  }).format(amountPence / 100);

/** Only card refunds have a usual time to give. Other methods vary. */
export function refundCopy(state: PaymentReturnedState, amount: string, isCard = false) {
  return {
    refunded: `We’ve refunded ${amount} to the card or account you paid with.${isCard ? " It usually takes 5 to 10 working days to show, depending on your bank." : ""}`,
    processing: `We’re refunding ${amount} to the card or account you paid with. We’ll email you again when we have an update.`,
    action: `Your ${amount} refund needs some information from you before it can go through. Our payment provider, Stripe, has emailed you about this. Please follow the steps in that email. If you can’t find it, reply to this one and I’ll help.`,
    failed: `We couldn’t complete your ${amount} refund. I’m sorry about the delay. I’ll look into it and contact you about the next step.`,
    free: "You weren’t charged, so there’s nothing to refund.",
  }[state];
}

export function paymentReturnedCopy(input: {
  reason: PaymentReturnedReason;
  event: string;
  amount: string;
  state: PaymentReturnedState;
  isGift: boolean;
  isCard?: boolean;
}) {
  const { reason, event, amount, state, isGift } = input;
  const thing = isGift ? "gift" : "booking";
  const payment = reason === "duplicate" ? "a duplicate payment" : "your payment";
  const refundHeading = {
    refunded: `We’ve refunded ${payment}`,
    processing: `We’re refunding ${payment}`,
    action: "Your refund needs some information from you",
    failed: "We couldn’t complete your refund",
    free: null,
  }[state];
  const notConfirmed = `Your ${thing} isn’t confirmed`;
  const heading =
    state === "free" ||
    (reason === "unavailable" && (state === "refunded" || state === "processing"))
      ? notConfirmed
      : refundHeading;
  const outcome = {
    duplicate: `Your ${thing} for ${event} is still confirmed. We received a second payment for an amount you’d already paid.`,
    cancelled: `Your ${thing} for ${event} had already been cancelled when we received your ${state === "free" ? "booking request" : "payment"}.`,
    unavailable: `I’m sorry, there was no longer a place available for ${event}.`,
  }[reason];
  return {
    subject: refundHeading ?? notConfirmed,
    heading: `${heading}.`,
    paragraphs: [
      outcome,
      refundCopy(state, amount, input.isCard),
      ...(reason === "unavailable"
        ? [
            `If you’d still like to ${isGift ? "give this as a gift" : "come"}, please reply and I’ll let you know what’s available.`,
          ]
        : reason === "cancelled"
          ? ["If you weren’t expecting this, please reply to this email."]
          : []),
    ],
  };
}

/** For payment methods that finish later, such as a bank debit, when the payment then fails. */
export function paymentFailedCopy(event: string, payment: "booking" | "gift" | "balance") {
  const heading = "Your payment didn’t go through";
  const paragraphs = {
    booking: [
      `Your payment for ${event} didn’t go through, so your place hasn’t been booked.`,
      "You can try again on the website or reply to this email if you’d like help.",
    ],
    gift: [
      `Your payment for ${event} didn’t go through, so the recipient’s place hasn’t been booked.`,
      "You can try again on the website or reply to this email if you’d like help.",
    ],
    balance: [
      `Your balance payment for ${event} didn’t go through. Your booking hasn’t changed and the balance is still due.`,
      "You can try again using your payment link or through My Studio.",
    ],
  }[payment];
  return { subject: heading, heading: `${heading}.`, paragraphs };
}
