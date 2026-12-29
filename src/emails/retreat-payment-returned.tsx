import { Heading, Text } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, headingStyle } from "./styles";

export type PaymentReturnedReason = "unavailable" | "cancelled" | "duplicate";

export function paymentReturnedCopy(reason: PaymentReturnedReason, event: string, amount: string) {
  const refund = `We’ve refunded the full ${amount} to the card or account you paid with. It can take up to 10 days to appear.`;
  if (reason === "duplicate")
    return {
      heading: "We’ve refunded a duplicate payment.",
      body: `This part of your booking for ${event} had already been paid. ${refund}`,
      next: "Your booking hasn’t changed, and there’s nothing you need to do.",
    };
  if (reason === "cancelled")
    return {
      heading: "We’ve refunded your payment.",
      body: `Your booking for ${event} had already been cancelled when this payment arrived. ${refund}`,
      next: "If you weren’t expecting this, please reply to this email.",
    };
  return {
    heading: "Your booking isn’t confirmed.",
    body: `Your payment for ${event} arrived after we’d stopped holding your place, and it had been booked by someone else. We’re sorry about that. ${refund}`,
    next: "If you’d still like to come, please reply to this email and we’ll let you know what’s available.",
  };
}

export default function RetreatPaymentReturnedEmail({
  firstName,
  heading,
  body,
  next,
}: { firstName: string } & ReturnType<typeof paymentReturnedCopy>) {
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
