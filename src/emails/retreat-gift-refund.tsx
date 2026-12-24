import { Heading, Text } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, headingStyle, mutedTextStyle } from "./styles";

type RetreatGiftRefundEmailProps = {
  firstName: string;
  retreatName: string;
  refundAmount: string | null;
};

export default function RetreatGiftRefundEmail({
  firstName,
  retreatName,
  refundAmount,
}: RetreatGiftRefundEmailProps) {
  return (
    <EmailLayout preview={`Gift purchase refund for ${retreatName}`}>
      <Heading as="h1" style={{ ...headingStyle, fontSize: "24px", lineHeight: "1.3" }}>
        Your gift purchase has been cancelled.
      </Heading>
      <Text style={bodyTextStyle}>Hi {firstName},</Text>
      <Text style={bodyTextStyle}>
        Your unredeemed gift purchase for {retreatName} has been cancelled.{" "}
        {refundAmount
          ? `A refund of ${refundAmount} has been submitted to your original payment method.`
          : "No refund is due."}
      </Text>
      {refundAmount && (
        <Text style={mutedTextStyle}>
          Your bank may take several working days to show the refund.
        </Text>
      )}
    </EmailLayout>
  );
}
