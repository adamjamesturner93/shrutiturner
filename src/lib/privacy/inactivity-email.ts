import "server-only";

import EventNoticeEmail from "@/emails/event-notice";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { RETENTION } from "@/lib/privacy/periods";

export const INACTIVITY_TEMPLATE = "account-inactivity";

const formatDay = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/London",
  }).format(date);

/** Warns someone that their account will be deleted. Throws if it couldn't be sent. */
export async function sendInactivityWarning(input: {
  user: { id: string; email: string; firstName: string | null };
  deleteOn: Date;
  /** Until when the record for a claim is kept, if they took part in exercise. */
  recordKeptUntil: Date | null;
  final: boolean;
}) {
  const day = formatDay(input.deleteOn);
  const content = {
    heading: `We'll delete your account on ${day}`,
    greeting: input.user.firstName || undefined,
    paragraphs: [
      `You haven't used your account on shrutiturner.co.uk for a while, so we'll delete it on ${day}. This can't be undone.`,
      "To keep your account, just log in before then.",
      "We'll delete your profile, your health information and your messages to us.",
      input.recordKeptUntil
        ? `Because you've taken part in exercise with us, we'll keep a limited record until ${formatDay(input.recordKeptUntil)}, in case of an injury or health claim. It includes your contact details, health declarations, the terms you accepted and what you took part in.`
        : "We'll also delete the record of the terms you accepted.",
      `We keep payment records for ${RETENTION.paymentYears} years. If you get our newsletter, you'll still receive it unless you unsubscribe.`,
    ],
    button: { label: "Log in to keep your account", url: buildAbsoluteUrl("/login") },
  };
  const result = await sendPostmarkReactEmail({
    to: input.user.email,
    userId: input.user.id,
    subject: input.final
      ? `Last reminder: your account will be deleted on ${day}`
      : `Your account will be deleted on ${day}`,
    react: EventNoticeEmail(content),
    textBody: [
      `Hi${content.greeting ? ` ${content.greeting}` : ""},`,
      ...content.paragraphs,
      `${content.button.label}: ${content.button.url}`,
    ].join("\n\n"),
    tag: INACTIVITY_TEMPLATE,
    templateKey: INACTIVITY_TEMPLATE,
    // The daily job tries again with the right date, so an old copy is never sent late.
    retryable: false,
    maxAttempts: 1,
  });
  if (result.skipped || result.status !== "sent") throw new Error("The warning wasn't sent");
}
