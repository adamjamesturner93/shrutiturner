import { Heading, Link, Section, Text, Hr } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import {
  buttonStyle,
  colors,
  fonts,
  headingStyle,
  bodyTextStyle,
  mutedTextStyle,
  dividerStyle,
} from "./styles";

export const APP_LOGIN_NOTE =
  "This button only works on the phone you asked from. On another device, type the code instead.";

interface AuthCodeEmailProps {
  code?: string;
  expiryMinutes?: number;
  /** Only for codes asked for in the mobile app. */
  appLoginUrl?: string;
}

export default function AuthCodeEmail({
  code = "847 291",
  expiryMinutes = 10,
  appLoginUrl,
}: AuthCodeEmailProps) {
  return (
    <EmailLayout preview={`Your login code is ${code}`}>
      <Heading
        as="h1"
        style={{
          ...headingStyle,
          fontSize: "24px",
          lineHeight: "1.3",
          marginBottom: "20px",
        }}
      >
        Your login code
      </Heading>

      <Text style={bodyTextStyle}>
        Enter this code to sign in to your account. The code will expire in {expiryMinutes} minutes.
      </Text>

      {/* Code Display */}
      <Section
        style={{
          backgroundColor: colors.secondaryBg,
          borderRadius: "8px",
          padding: "32px 28px",
          textAlign: "center" as const,
          margin: "8px 0 28px",
          border: `1px solid ${colors.border}`,
        }}
      >
        <Text
          style={{
            fontFamily: "'SF Mono', 'Roboto Mono', Menlo, monospace",
            color: colors.brandDark,
            fontSize: "40px",
            fontWeight: "700",
            letterSpacing: "0.2em",
            margin: "0",
            lineHeight: "1",
          }}
        >
          {code}
        </Text>
        <Text
          style={{
            fontFamily: fonts.body,
            color: colors.muted,
            fontSize: "13px",
            margin: "16px 0 0 0",
          }}
        >
          Expires in {expiryMinutes} minutes
        </Text>
      </Section>

      {appLoginUrl ? (
        <Section style={{ textAlign: "center" as const, margin: "0 0 28px" }}>
          <Link href={appLoginUrl} style={buttonStyle}>
            Log in to the app
          </Link>
          <Text style={{ ...mutedTextStyle, margin: "16px 0 0 0" }}>{APP_LOGIN_NOTE}</Text>
        </Section>
      ) : null}

      <Hr style={dividerStyle} />

      <Text style={mutedTextStyle}>
        {
          "If you didn't request this code, you can safely ignore this email. Someone may have entered your email address by mistake."
        }
      </Text>

      <Text style={{ ...mutedTextStyle, marginTop: "16px" }}>
        {"For security, never share this code with anyone. We'll never ask you for it."}
      </Text>
    </EmailLayout>
  );
}
