import { Heading, Link, Section, Text } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, buttonStyle, colors, headingStyle, mutedTextStyle } from "./styles";

type GiftPurchaseConfirmationEmailProps = {
  firstName: string;
  recipientName: string;
  recipientEmail: string;
  eventName: string;
  eventDates: string;
  amountPaid: string;
  manageUrl: string;
  refundNotes?: string;
};

/** Sent to the buyer when the gift itself goes straight to the recipient. */
export default function GiftPurchaseConfirmationEmail({
  firstName,
  recipientName,
  recipientEmail,
  eventName,
  eventDates,
  amountPaid,
  manageUrl,
  refundNotes,
}: GiftPurchaseConfirmationEmailProps) {
  return (
    <EmailLayout preview={`Your gift for ${recipientName} is confirmed`}>
      <Heading as="h1" style={headingStyle}>
        Your gift is confirmed
      </Heading>
      <Text style={bodyTextStyle}>Hi {firstName},</Text>
      <Text style={bodyTextStyle}>
        Thank you. {recipientName}’s place at {eventName} is reserved, and we’re emailing the gift
        to {recipientEmail}.
      </Text>
      <Section
        style={{
          backgroundColor: colors.secondaryBg,
          borderRadius: "8px",
          padding: "24px",
          margin: "20px 0",
        }}
      >
        <Text style={{ ...bodyTextStyle, margin: "0 0 8px" }}>
          <strong>When:</strong> {eventDates}
        </Text>
        <Text style={{ ...bodyTextStyle, margin: "0" }}>
          <strong>Paid:</strong> {amountPaid}
        </Text>
      </Section>
      {refundNotes && <Text style={bodyTextStyle}>{refundNotes}</Text>}
      <Section style={{ textAlign: "center", margin: "24px 0" }}>
        <Link href={manageUrl} style={buttonStyle}>
          View your gift
        </Link>
      </Section>
      <Text style={mutedTextStyle}>
        If that email address isn’t right, reply to this email and we’ll correct it.
      </Text>
    </EmailLayout>
  );
}
