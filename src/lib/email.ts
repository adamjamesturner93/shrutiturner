import OnboardingEmail from "../emails/onboarding";
import { getBaseSiteUrlFromEnv } from "@/lib/env";
import { db } from "@/lib/db";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
// NOTE: This client must be initialized in a server-side environment (e.g. Supabase Edge Function)
// Do not expose your API key in the frontend bundle.
const POSTMARK_API_KEY = process.env.POSTMARK_API_KEY || "POSTMARK_API_TEST";
void POSTMARK_API_KEY;
const APP_URL = getBaseSiteUrlFromEnv();

async function hasExistingOneToOneApplication(params: { email: string; userId?: string | null }) {
  const normalizedEmail = params.email.trim().toLowerCase();
  const applicationFilters =
    params.userId && normalizedEmail
      ? [{ userId: params.userId }, { applicantEmail: normalizedEmail }]
      : normalizedEmail
        ? [{ applicantEmail: normalizedEmail }]
        : params.userId
          ? [{ userId: params.userId }]
          : [];

  const [application, profile] = await Promise.all([
    applicationFilters.length
      ? db.coachingApplication.findFirst({
          where: { OR: applicationFilters },
          select: { id: true },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve(null),
    params.userId
      ? db.coachingClientProfile.findUnique({
          where: { userId: params.userId },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);

  return Boolean(application || profile);
}

/** Commas, semicolons, backslashes and line breaks have meaning in a calendar file. */
function escapeCalendarText(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/([;,])/g, "\\$1")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Lines may hold 75 bytes. Longer ones continue on the next line, after a space. */
function foldCalendarLine(line: string) {
  const lines: string[] = [];
  let current = "";
  for (const character of line) {
    if (Buffer.byteLength(current + character) > 75) {
      lines.push(current);
      current = " ";
    }
    current += character;
  }
  return [...lines, current].join("\r\n");
}

export function buildCalendarInvite(params: {
  /** The same event keeps the same ID, so adding it again updates it rather than repeating it. */
  uid: string;
  updatedAt: Date;
  eventName: string;
  startTime: Date;
  endTime: Date;
  description: string;
  location: string;
  url: string;
}) {
  const formatDate = (date: Date) => date.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Shruti Turner Coaching//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${params.uid}@shrutiturner.co.uk`,
    `SEQUENCE:${Math.floor(params.updatedAt.getTime() / 60_000)}`,
    `DTSTAMP:${formatDate(new Date())}`,
    `DTSTART:${formatDate(params.startTime)}`,
    `DTEND:${formatDate(params.endTime)}`,
    `SUMMARY:${escapeCalendarText(params.eventName)}`,
    `DESCRIPTION:${escapeCalendarText(params.description)}`,
    `LOCATION:${escapeCalendarText(params.location)}`,
    `URL:${params.url}`,
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(foldCalendarLine)
    .join("\r\n");
}

export async function sendWelcomeEmail(email: string, firstName: string, userId?: string | null) {
  try {
    const hasOneToOneApplication = await hasExistingOneToOneApplication({ email, userId }).catch(
      () => false
    );
    const react = OnboardingEmail({
      firstName,
      offersUrl: `${APP_URL}/coaching`,
      enquireUrl: `${APP_URL}/coaching/enquire`,
      dashboardUrl: `${APP_URL}/dashboard/coaching`,
      healthUrl: `${APP_URL}/dashboard/health`,
      hasOneToOneApplication,
    });

    const textBody = hasOneToOneApplication
      ? [
          `Hi ${firstName || "there"},`,
          "",
          "Your studio account is ready.",
          "You can now use your dashboard to track your coaching enquiry, recommendation, payment invitation, health details and account information.",
          `1:1 dashboard: ${APP_URL}/dashboard/coaching`,
          `Health details: ${APP_URL}/dashboard/health`,
        ]
      : [
          `Hi ${firstName || "there"},`,
          "",
          "Your studio account is ready.",
          "You can use it to manage your health details, account information and any future coaching enquiry or payment invitation.",
          `Explore 1:1 offers: ${APP_URL}/coaching`,
          `Enquire about 1:1 support: ${APP_URL}/coaching/enquire`,
        ];

    await sendPostmarkReactEmail({
      to: email,
      subject: "Your studio account is ready",
      category: "transactional",
      react,
      textBody: textBody.join("\n"),
      tag: "account-welcome",
      templateKey: "account-welcome",
      metadata: {
        emailType: "account-welcome",
      },
      dispatchMode: "immediate_best_effort",
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to send welcome email", error);
    return { success: false, error };
  }
}
