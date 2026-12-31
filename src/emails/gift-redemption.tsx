import { Heading, Link, Section, Text } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, buttonStyle, colors, headingStyle, mutedTextStyle } from "./styles";

interface GiftRedemptionEmailProps {
  recipientName: string;
  purchaserName: string;
  productTitle: string;
  giftMessage?: string | null;
  redemptionUrl: string;
  sendToBuyer?: boolean;
  refundNotes?: string;
  /** The recipient has redeemed the gift, so this confirms their place. */
  claimed?: boolean;
}

export default function GiftRedemptionEmail({
  recipientName,
  purchaserName,
  productTitle,
  giftMessage,
  redemptionUrl,
  sendToBuyer = false,
  refundNotes,
  claimed = false,
}: GiftRedemptionEmailProps) {
  return (
    <EmailLayout
      preview={
        sendToBuyer
          ? `Your gift for ${productTitle} is ready to forward`
          : claimed
            ? `Your place is confirmed: ${productTitle}`
            : `${purchaserName} has sent you a gift`
      }
    >
      <Heading as="h1" style={headingStyle}>
        {sendToBuyer
          ? "Your gift is ready to share."
          : claimed
            ? "Your place is confirmed."
            : `A gift from ${purchaserName}.`}
      </Heading>

      <Text style={bodyTextStyle}>
        {sendToBuyer
          ? `You bought a gift for ${productTitle}. Use the link below when you're ready to send it on to ${recipientName}.`
          : claimed
            ? `You've redeemed your gift from ${purchaserName}, and your place at ${productTitle} is linked to your account.`
            : `${purchaserName} has gifted you ${productTitle}.`}
      </Text>

      {refundNotes && <Text style={bodyTextStyle}>{refundNotes}</Text>}
      {giftMessage ? (
        <Section
          style={{
            backgroundColor: colors.secondaryBg,
            borderRadius: "8px",
            padding: "24px",
            margin: "20px 0",
          }}
        >
          <Text style={{ ...mutedTextStyle, margin: 0 }}>{giftMessage}</Text>
        </Section>
      ) : null}

      <Section style={{ textAlign: "center", margin: "24px 0" }}>
        <Link href={redemptionUrl} style={buttonStyle}>
          {sendToBuyer ? "Open gift link" : claimed ? "View your booking" : "Redeem your gift"}
        </Link>
      </Section>

      <Text style={mutedTextStyle}>
        {sendToBuyer
          ? "This link reserves the gifted place and can be forwarded whenever you're ready."
          : claimed
            ? "You can find your booking and anything left to complete in My Studio."
            : "You'll be guided through the next steps after signing in or creating an account."}
      </Text>
    </EmailLayout>
  );
}
