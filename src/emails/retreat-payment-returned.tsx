import { Heading, Text } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, headingStyle } from "./styles";

export type RetreatPaymentReturnedEmailProps = {
  firstName: string;
  heading: string;
  paragraphs: string[];
  /** References for the admin copy only. */
  details?: Array<[label: string, value: string]>;
};

export default function RetreatPaymentReturnedEmail({
  firstName,
  heading,
  paragraphs,
  details = [],
}: RetreatPaymentReturnedEmailProps) {
  return (
    <EmailLayout preview={heading}>
      <Heading as="h1" style={{ ...headingStyle, fontSize: "24px", lineHeight: "1.3" }}>
        {heading}
      </Heading>
      <Text style={bodyTextStyle}>Hi {firstName},</Text>
      {paragraphs.map((text) => (
        <Text key={text} style={bodyTextStyle}>
          {text}
        </Text>
      ))}
      {details.length ? (
        <Text style={{ ...bodyTextStyle, overflowWrap: "anywhere" }}>
          {details.map(([label, value]) => (
            <span key={label}>
              {label}: {value}
              <br />
            </span>
          ))}
        </Text>
      ) : null}
    </EmailLayout>
  );
}

export function paymentReturnedText({
  firstName,
  heading,
  paragraphs,
  details = [],
}: RetreatPaymentReturnedEmailProps) {
  return [
    `Hi ${firstName},`,
    heading,
    ...paragraphs,
    ...(details.length ? [details.map(([label, value]) => `${label}: ${value}`).join("\n")] : []),
  ].join("\n\n");
}
