import { Heading, Text } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, headingStyle } from "./styles";

export type PaymentReturnedReason = "unavailable" | "cancelled" | "duplicate";
/** Stripe can take days to complete a refund, and a free ticket has nothing to refund. */
export type PaymentReturnedState = "refunded" | "processing" | "free";

export function paymentReturnedCopy(
  reason: PaymentReturnedReason,
  event: string,
  amount: string,
  state: PaymentReturnedState
) {
  const refund = {
    refunded: `We’ve refunded the full ${amount} to the card or account you paid with. It can take up to 10 days to appear.`,
    processing: `We’re refunding the full ${amount} to the card or account you paid with. We’ll email you again once the refund has gone through.`,
    free: "You weren’t charged, so there’s nothing to refund.",
  }[state];
  const refunding = state === "processing" ? "We’re refunding" : "We’ve refunded";
  if (reason === "duplicate")
    return {
      heading: `${refunding} a duplicate payment.`,
      body: `This part of your booking for ${event} had already been paid. ${refund}`,
      next: "Your booking hasn’t changed, and there’s nothing you need to do.",
    };
  if (reason === "cancelled")
    return {
      heading: state === "free" ? "Your booking isn’t confirmed." : `${refunding} your payment.`,
      body: `Your booking for ${event} had already been cancelled when this ${state === "free" ? "order" : "payment"} arrived. ${refund}`,
      next: "If you weren’t expecting this, please reply to this email.",
    };
  return {
    heading: "Your booking isn’t confirmed.",
    body: `Your ${state === "free" ? "order" : "payment"} for ${event} arrived after we’d stopped holding your place, and it had been booked by someone else. We’re sorry about that. ${refund}`,
    next: "If you’d still like to come, please reply to this email and we’ll let you know what’s available.",
  };
}

/** For payment methods that finish later, such as a bank debit, when the payment then fails. */
export function paymentFailedCopy(event: string, balance: boolean) {
  return {
    heading: "Your payment didn’t go through.",
    body: balance
      ? `Your latest payment for ${event} wasn’t completed. Your booking hasn’t changed, and this amount is still due.`
      : `Your payment for ${event} wasn’t completed, so your place isn’t booked.`,
    next: balance
      ? "You can try again from the payment link we sent you, or from your booking in My Studio."
      : "If you’d still like to come, you can book again on the website or reply to this email.",
  };
}

export default function RetreatPaymentReturnedEmail({
  firstName,
  heading,
  body,
  next,
}: { firstName: string } & ReturnType<typeof paymentFailedCopy>) {
  return (
    <EmailLayout preview={heading}>
      <Heading as="h1" style={{ ...headingStyle, fontSize: "24px", lineHeight: "1.3" }}>
        {heading}
      </Heading>
      <Text style={bodyTextStyle}>Hi {firstName},</Text>
      <Text style={bodyTextStyle}>{body}</Text>
      <Text style={bodyTextStyle}>{next}</Text>
    </EmailLayout>
  );
}
