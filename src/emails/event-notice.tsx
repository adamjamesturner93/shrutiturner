import { Heading, Link, Section, Text } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, buttonStyle, headingStyle } from "./styles";

/** A short email about an event: a heading, some paragraphs and one thing to do. */
export default function EventNoticeEmail({
  heading,
  greeting,
  paragraphs,
  button,
  signOff = false,
}: {
  heading: string;
  greeting?: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  signOff?: boolean;
}) {
  return (
    <EmailLayout preview={heading}>
      <Heading as="h1" style={{ ...headingStyle, fontSize: "24px", lineHeight: "1.3" }}>
        {heading}
      </Heading>
      {greeting ? <Text style={bodyTextStyle}>Hi {greeting},</Text> : null}
      {paragraphs.map((paragraph, index) => (
        <Text key={index} style={{ ...bodyTextStyle, whiteSpace: "pre-line" }}>
          {paragraph}
        </Text>
      ))}
      {button ? (
        <Section style={{ margin: "28px 0", textAlign: "center" }}>
          <Link href={button.url} style={buttonStyle}>
            {button.label}
          </Link>
        </Section>
      ) : null}
      {signOff ? <Text style={bodyTextStyle}>Shruti</Text> : null}
    </EmailLayout>
  );
}
