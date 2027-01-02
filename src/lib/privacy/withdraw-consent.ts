import "server-only";

import EventNoticeEmail from "@/emails/event-notice";
import { badRequest } from "@/lib/api/errors";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { getPrivateRecordsEmail } from "@/lib/env";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import {
  areDeletionRulesOn,
  assertDeletionRulesReady,
  deleteHealthInformation,
} from "@/lib/privacy/erase";
import { findAccountHold } from "@/lib/privacy/holds";
import { captureParticipation } from "@/lib/privacy/participation";

/** Off until the newer rules are, because it deletes health information straight away. */
export const canWithdrawHealthConsent = () => areDeletionRulesOn();

/** Deletes someone's health information because they asked, apart from the record for a claim. */
export async function withdrawHealthConsent(userId: string, now = new Date()) {
  if (!canWithdrawHealthConsent())
    throw badRequest("Please email shruti@shrutiturner.co.uk and we'll do this for you.");
  assertDeletionRulesReady();
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, firstName: true, lastName: true },
  });
  if (await findAccountHold(userId, now))
    throw badRequest(
      "We can't do this automatically at the moment. Please email shruti@shrutiturner.co.uk and we'll help."
    );

  await captureParticipation({ now, only: { userId, email: user.email } });
  const email = { equals: user.email, mode: "insensitive" as const };
  await db.$transaction(async (tx) => {
    await deleteHealthInformation(tx, userId);
    const answers = { medicalConditions: null, mobilityNeeds: null };
    await tx.retreatBooking.updateMany({
      where: { OR: [{ attendeeUserId: userId }, { attendeeUserId: null, attendeeEmail: email }] },
      data: answers,
    });
    await tx.retreatAttendee.updateMany({
      where: { OR: [{ userId }, { userId: null, email }] },
      data: { mobilityNeeds: null },
    });
    await tx.coachingApplication.updateMany({
      where: { userId },
      data: { answersJson: {}, consultationNotes: null },
    });
    await tx.participationPerson.updateMany({
      where: { userId },
      data: { healthWithdrawnAt: now },
    });
    await tx.deletionLog.create({ data: { rule: "healthConsentWithdrawn", count: 1 } });
  });

  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;
  const content = {
    heading: `${name} has withdrawn consent to use their health information`,
    paragraphs: [
      "Their health information has been deleted from the website. Please stop using any copies, such as in Everfit or your own notes.",
      "Pause coaching, or anything else that depends on it, until you've spoken to them.",
    ],
    button: { label: "Open their profile", url: buildAbsoluteUrl(`/admin/members/${userId}`) },
  };
  await sendPostmarkReactEmail({
    to: getPrivateRecordsEmail(),
    userId,
    subject: content.heading,
    react: EventNoticeEmail(content),
    textBody: [
      content.heading,
      ...content.paragraphs,
      `${content.button.label}: ${content.button.url}`,
    ].join("\n\n"),
    tag: "health-consent-withdrawn",
    dispatchMode: "immediate_best_effort",
  });
}
