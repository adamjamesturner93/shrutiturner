import "server-only";

import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { badRequest } from "@/lib/api/errors";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { LEGAL_DOCUMENTS_BY_SLUG } from "@/data/legal-documents";
import EventNoticeEmail from "@/emails/event-notice";
import { db } from "@/lib/db";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { addMonths } from "@/lib/privacy/activity";
import { RETENTION } from "@/lib/privacy/periods";

const BATCH = 100;
const TIME_LIMIT_MS = 40_000;

const policy = LEGAL_DOCUMENTS_BY_SLUG.privacy;
/** One per version, so nobody is told twice about the same change. */
export const POLICY_EMAIL_TEMPLATE = `privacy-policy-${policy.version}`;
const takesEffect = new Date(`${policy.effectiveDate}T00:00:00.000Z`);

/** People who already had an account when the policy changed, and haven't been told. */
async function findPeopleToTell(now: Date) {
  // Email records are cleared after a year, so stop well before anyone could be told twice.
  if (now < takesEffect || now > addMonths(takesEffect, 6)) return [];
  const told = await db.emailDelivery.findMany({
    where: { templateKey: POLICY_EMAIL_TEMPLATE, userId: { not: null } },
    select: { userId: true },
  });
  const toldIds = new Set(told.map(({ userId }) => userId));
  const users = await db.user.findMany({
    where: { deletedAt: null, createdAt: { lt: takesEffect } },
    select: { id: true, email: true, firstName: true },
    orderBy: { createdAt: "asc" },
  });
  return users.filter(({ id }) => !toldIds.has(id));
}

export async function countPeopleToTell(now = new Date()) {
  return (await findPeopleToTell(now)).length;
}

async function tell(user: { id: string; email: string; firstName: string | null }) {
  const content = {
    heading: "We've updated our Privacy Policy",
    greeting: user.firstName || undefined,
    paragraphs: [
      "You have an account on shrutiturner.co.uk, so we'd like to tell you about some changes to how we look after your information.",
      "The policy now says exactly how long we keep each kind of information, which companies we use, and that we delete accounts nobody is using. We'll always email you twice before deleting yours, and logging in keeps it.",
      `If you take part in exercise with us, we keep a limited record for ${RETENTION.participationYears} years afterwards, in case of a legal claim. We also use information to produce anonymous totals, which can't identify you.`,
      "You don't need to do anything now. We've updated the health data consent too, so we'll ask you to agree to it when you next use something that needs your health information.",
    ],
    button: { label: "Read the Privacy Policy", url: buildAbsoluteUrl("/privacy") },
    signOff: true,
  };
  await sendPostmarkReactEmail({
    to: user.email,
    userId: user.id,
    subject: content.heading,
    react: EventNoticeEmail(content),
    textBody: [
      `Hi${content.greeting ? ` ${content.greeting}` : ""},`,
      ...content.paragraphs,
      `${content.button.label}: ${content.button.url}`,
      "Shruti",
    ].join("\n\n"),
    tag: "privacy-policy-update",
    templateKey: POLICY_EMAIL_TEMPLATE,
    // If it fails, it's saved and tried again with the other emails.
    dispatchMode: "immediate_best_effort",
  });
}

/** Emails as many people as there's time for. Returns how many are still to tell. */
export async function sendPolicyEmails(actorUserId: string, now = new Date()) {
  if (now < takesEffect) throw badRequest("The new policy isn't in effect yet.");
  const people = await findPeopleToTell(now);
  const stopAt = Date.now() + TIME_LIMIT_MS;
  let sent = 0;
  for (const person of people.slice(0, BATCH)) {
    if (Date.now() > stopAt) break;
    // Someone else may have pressed the button too.
    const already = await db.emailDelivery.findFirst({
      where: { templateKey: POLICY_EMAIL_TEMPLATE, userId: person.id },
      select: { id: true },
    });
    if (already) continue;
    await tell(person);
    sent += 1;
  }
  await createAdminActionLog({
    actorUserId,
    actionType: "privacy_policy_emailed",
    targetType: "privacy_policy",
    targetId: policy.version,
    metadataJson: { sent },
  });
  return { sent, left: await countPeopleToTell(now) };
}
