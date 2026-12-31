import { Heading, Section, Text, Link, Hr } from "@react-email/components";
import { EmailLayout } from "./components/email-layout";
import {
  colors,
  fonts,
  headingStyle,
  bodyTextStyle,
  mutedTextStyle,
  buttonStyle,
  dividerStyle,
} from "./styles";

interface RetreatBookingEmailProps {
  eventNoun?: "retreat" | "workshop";
  /** Joined from My Studio, so there is no travel or packing information to follow. */
  isOnline?: boolean;
  firstName?: string;
  retreatName?: string;
  retreatDates?: string;
  retreatLocation?: string;
  depositAmount?: string;
  totalPrice?: string;
  remainderAmount?: string;
  remainderDueDate?: string;
  bookingUrl?: string;
  /** The booking link opens the buyer's own details, health check and agreements. */
  setupInBooking?: boolean;
  /** Pays the remaining balance without signing in. */
  balanceUrl?: string;
  /** Shown when the event is too close for the usual reminder. */
  soon?: string;
  transactionRef?: string;
  paidInFull?: boolean;
  refundNotes?: string;
  guestInstructions?: string;
  extras?: string[];
  bedArrangement?: string;
}

export default function RetreatBookingEmail({
  eventNoun = "retreat",
  isOnline = false,
  firstName = "there",
  retreatName = "Rest & Restore: A Weekend Retreat in the Cotswolds",
  retreatDates = "16:00 18th - 14:00 20th September 2026",
  retreatLocation = "Meadow House, Cirencester, Cotswolds",
  depositAmount = "\u00a3150.00",
  totalPrice = "\u00a3595.00",
  remainderAmount = "\u00a3445.00",
  remainderDueDate = "18 August 2026",
  bookingUrl = "https://shrutiturner.co.uk/dashboard/retreats",
  setupInBooking = isOnline,
  balanceUrl,
  soon,
  transactionRef = "RT-2026-0342",
  paidInFull = false,
  refundNotes,
  guestInstructions,
  extras = [],
  bedArrangement,
}: RetreatBookingEmailProps) {
  const paymentRows = [
    ...(bedArrangement ? [{ label: "Bed arrangement", value: bedArrangement }] : []),
    { label: refundNotes ? "Total cost" : `Total ${eventNoun} price`, value: totalPrice },
    {
      label: paidInFull ? "Paid in full" : "Deposit paid",
      value: paidInFull ? totalPrice : depositAmount,
      highlight: true,
    },
    ...(paidInFull
      ? []
      : [
          { label: refundNotes ? "Remaining balance" : "Remainder due", value: remainderAmount },
          { label: refundNotes ? "Balance due" : "Due by", value: remainderDueDate },
        ]),
    { label: "Reference", value: transactionRef },
  ];

  return (
    <EmailLayout
      preview={paidInFull ? `Payment received: ${retreatName}` : `Deposit received: ${retreatName}`}
    >
      <Heading
        as="h1"
        style={{
          ...headingStyle,
          fontSize: "24px",
          lineHeight: "1.3",
          marginBottom: "8px",
        }}
      >
        Your {eventNoun} place is secured.
      </Heading>
      <Text
        style={{
          ...mutedTextStyle,
          fontSize: "15px",
          marginBottom: "24px",
        }}
      >
        {paidInFull
          ? "Payment received — you're confirmed."
          : "Deposit received — you're confirmed."}
      </Text>

      <Text style={bodyTextStyle}>Hi {firstName},</Text>

      <Text style={bodyTextStyle}>
        {paidInFull
          ? `Wonderful news — your payment has been received and your place on the ${eventNoun} is now secured. I'm so pleased you'll be joining.`
          : `Wonderful news — your deposit has been received and your place on the ${eventNoun} is now secured. I'm so pleased you'll be joining.`}
      </Text>

      {soon && (
        <Text style={bodyTextStyle}>
          <strong>{soon}</strong>
        </Text>
      )}
      {guestInstructions && <Text style={bodyTextStyle}>{guestInstructions}</Text>}

      {/* Retreat Details Card */}
      <Section
        style={{
          backgroundColor: colors.brandAccent,
          borderRadius: "8px",
          padding: "32px 28px",
          margin: "8px 0 0",
        }}
      >
        <Heading
          as="h2"
          style={{
            fontFamily: fonts.heading,
            color: colors.brandWhite,
            fontSize: "20px",
            fontWeight: "700",
            lineHeight: "1.3",
            margin: "0 0 20px 0",
          }}
        >
          {retreatName}
        </Heading>

        {[
          { label: "When", value: retreatDates },
          { label: "Location", value: retreatLocation },
          ...(extras.length > 0 ? [{ label: "Optional extras", value: extras.join(", ") }] : []),
        ].map((item) => (
          <Section key={item.label} style={{ marginBottom: "12px" }}>
            <Text
              style={{
                fontFamily: fonts.body,
                color: colors.brandWhite,
                fontSize: "12px",
                textTransform: "uppercase" as const,
                letterSpacing: "0.06em",
                fontWeight: "600",
                margin: "0 0 2px 0",
              }}
            >
              {item.label}
            </Text>
            <Text
              style={{
                fontFamily: fonts.body,
                color: colors.brandWhite,
                fontSize: "16px",
                fontWeight: "500",
                margin: "0",
              }}
            >
              {item.value}
            </Text>
          </Section>
        ))}
      </Section>

      {/* Payment Summary Card */}
      <Section
        style={{
          backgroundColor: "#ffffff",
          border: `1px solid ${colors.border}`,
          borderRadius: "0 0 8px 8px",
          padding: "28px",
          marginBottom: "28px",
        }}
      >
        <Text
          style={{
            fontFamily: fonts.body,
            color: colors.muted,
            fontSize: "12px",
            textTransform: "uppercase" as const,
            letterSpacing: "0.06em",
            fontWeight: "600",
            margin: "0 0 16px 0",
          }}
        >
          Payment Summary
        </Text>

        {/* Row items */}
        {refundNotes && <Text style={bodyTextStyle}>{refundNotes}</Text>}
        {paymentRows.map((item, i) => (
          <Section
            key={item.label}
            style={{
              display: "flex",
              marginBottom: i < paymentRows.length - 1 ? "10px" : "0",
              paddingBottom: i < paymentRows.length - 1 ? "10px" : "0",
              borderBottom: i < paymentRows.length - 1 ? `1px solid ${colors.border}` : "none",
            }}
          >
            <Text
              style={{
                fontFamily: fonts.body,
                color: colors.muted,
                fontSize: "14px",
                margin: "0",
                display: "inline" as const,
              }}
            >
              {item.label}
            </Text>
            <Text
              style={{
                fontFamily: fonts.body,
                color: item.highlight ? colors.brandAccent : colors.brandDark,
                fontSize: "14px",
                fontWeight: item.highlight ? "600" : "500",
                margin: "0 0 0 auto",
                textAlign: "right" as const,
              }}
            >
              {item.value}
            </Text>
          </Section>
        ))}
      </Section>

      <Section style={{ textAlign: "center" as const, marginBottom: "8px" }}>
        <Link href={bookingUrl} style={buttonStyle}>
          {setupInBooking ? "Complete your setup" : "View your booking"}
        </Link>
      </Section>
      {balanceUrl ? (
        <Text style={{ ...bodyTextStyle, textAlign: "center" as const }}>
          <Link
            href={balanceUrl}
            style={{ color: colors.brandAccent, textDecoration: "underline" }}
          >
            Pay your remaining balance
          </Link>{" "}
          any time up to {remainderDueDate}.
        </Text>
      ) : null}

      <Hr style={dividerStyle} />

      <Text style={mutedTextStyle}>
        {isOnline
          ? "Please complete your setup before the day. You'll join the workshop from My Studio."
          : "I'll be in touch closer to the date with full joining instructions, including what to bring and how to get there."}
      </Text>

      <Text style={{ ...bodyTextStyle, marginTop: "24px" }}>
        So looking forward to this,
        <br />
        Shruti
      </Text>
    </EmailLayout>
  );
}
