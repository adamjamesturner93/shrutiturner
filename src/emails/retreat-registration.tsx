import { Heading, Link, Text } from "@react-email/components";
import { EmailLayout } from "@/emails/components/email-layout";
import { bodyTextStyle, buttonStyle, headingStyle, mutedTextStyle } from "@/emails/styles";

export default function RetreatRegistrationEmail({
  name,
  title,
  url,
  shareWith,
  reminder = false,
}: {
  name: string;
  title: string;
  url: string;
  /** The guest's name, when this goes to the buyer of a pair to share the link themselves. */
  shareWith?: string;
  /** Sent shortly before the event to someone who hasn't finished. */
  reminder?: boolean;
}) {
  if (shareWith)
    return (
      <EmailLayout preview={`A link to share with ${shareWith} for ${title}`}>
        <Heading as="h1" style={{ ...headingStyle, fontSize: "28px", marginBottom: "24px" }}>
          A link to share with {shareWith}
        </Heading>
        <Text style={bodyTextStyle}>Hi {name},</Text>
        <Text style={bodyTextStyle}>
          {shareWith}’s place at {title} is reserved. Send them this link so they can sign in or
          create their own account and complete their registration.
        </Text>
        <Link href={url} style={{ ...bodyTextStyle, wordBreak: "break-all" }}>
          {url}
        </Link>
        <Text style={bodyTextStyle}>
          The link works for one person, so please share it only with {shareWith}. You don’t need to
          use it for your own place.
        </Text>
        <Text style={{ ...mutedTextStyle, marginTop: "24px" }}>
          Their health information is private. You can see whether their setup is complete, but not
          their answers.
        </Text>
        <Text style={bodyTextStyle}>
          See you soon,
          <br />
          Shruti
        </Text>
      </EmailLayout>
    );
  return (
    <EmailLayout preview={`Your place at ${title} — get ready in My Studio`}>
      <Heading as="h1" style={{ ...headingStyle, fontSize: "28px", marginBottom: "24px" }}>
        Your place at {title}
      </Heading>
      <Text style={bodyTextStyle}>Hi {name},</Text>
      <Text style={bodyTextStyle}>
        {reminder
          ? `${title} is coming up, and there’s still something for you to do before you can take part. Sign in to My Studio to see what’s left.`
          : "Your place is reserved. Next, sign in or create your account to get ready in My Studio."}
      </Text>
      <Text style={bodyTextStyle}>
        We’ll guide you through any details and agreements needed before you attend. If you already
        have a profile, you can review and confirm your existing information.
      </Text>
      <Link href={url} style={buttonStyle}>
        Complete my attendee setup
      </Link>
      <Text style={{ ...mutedTextStyle, marginTop: "24px" }}>
        Your health information is private. Only you and authorised staff can see it. The person who
        booked your place can see whether your setup is complete, but not your private answers.
      </Text>
      <Text style={bodyTextStyle}>
        See you soon,
        <br />
        Shruti
      </Text>
    </EmailLayout>
  );
}
