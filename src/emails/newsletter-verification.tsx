import { Heading, Link, Section, Text } from "@react-email/components";
import { CANONICAL_LEAD_MAGNET } from "@/lib/newsletter/lead-magnet";
import { EmailLayout } from "./components/email-layout";
import { bodyTextStyle, buttonStyle, colors, headingStyle } from "./styles";

interface NewsletterVerificationEmailProps {
  firstName?: string;
  leadMagnetTitle?: string;
  privacyUrl: string;
  unsubscribeUrl: string;
  verificationUrl: string;
}

export default function NewsletterVerificationEmail({
  firstName = "there",
  leadMagnetTitle = CANONICAL_LEAD_MAGNET.title,
  privacyUrl,
  unsubscribeUrl,
  verificationUrl,
}: NewsletterVerificationEmailProps) {
  return (
    <EmailLayout
      preview="You’re nearly there! Your welcome gift is waiting"
      unsubscribeUrl={unsubscribeUrl}
      privacyUrl={privacyUrl}
      category="marketing"
    >
      <Heading
        as="h1"
        style={{ ...headingStyle, fontSize: "26px", lineHeight: "1.2", marginBottom: "24px" }}
      >
        Confirm your email
      </Heading>

      <Text style={bodyTextStyle}>Hi {firstName},</Text>

      <Text style={bodyTextStyle}>
        Thanks for signing up. Confirm your email address to receive the welcome gift,{" "}
        <em>{leadMagnetTitle}</em>.
      </Text>

      <Section
        style={{
          backgroundColor: "#f6efe7",
          border: `1px solid ${colors.border}`,
          borderRadius: "10px",
          padding: "24px",
          margin: "24px 0",
        }}
      >
        <Text style={{ ...bodyTextStyle, margin: "0 0 16px 0" }}>
          This confirmation link is valid for 24 hours. No marketing emails are sent until you
          confirm.
        </Text>
        <Link href={verificationUrl} style={buttonStyle}>
          Confirm my subscription &amp; get my welcome gift
        </Link>
      </Section>

      <Text style={bodyTextStyle}>
        By confirming, you agree to receive occasional emails about new writing, useful resources
        and ways to work together. You can unsubscribe at any time.
      </Text>

      <Text style={bodyTextStyle}>
        Read the privacy policy:{" "}
        <Link href={privacyUrl} style={{ color: colors.brandAccent, textDecoration: "underline" }}>
          {privacyUrl}
        </Link>
      </Text>
    </EmailLayout>
  );
}
