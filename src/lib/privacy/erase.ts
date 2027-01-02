import "server-only";

import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { addMonths, getActivity } from "@/lib/privacy/activity";
import {
  addToDeletionList,
  type DeletionReason,
  removeFromDeletionList,
} from "@/lib/privacy/deletion-list";
import { findAccountHold } from "@/lib/privacy/holds";
import { captureParticipation } from "@/lib/privacy/participation";
import { RETENTION } from "@/lib/privacy/periods";

type Tx = Prisma.TransactionClient;

export const anonymisedEmail = (userId: string) => `deleted+${userId}@redacted.invalid`;

export const areDeletionRulesOn = () => env.DELETION_RULES === "on";

/** Refuses to run half set up: without these, something could be lost or brought back. */
export function assertDeletionRulesReady() {
  if (env.PARTICIPATION_RECORDS !== "on")
    throw new Error("DELETION_RULES needs PARTICIPATION_RECORDS to be on");
  if (!env.DELETION_LIST_TOKEN) throw new Error("DELETION_RULES needs DELETION_LIST_TOKEN");
}

/** Clears what was sent. The row stays, so that newsletter totals still add up. */
export async function redactEmailRecords(tx: Tx, ids: string[], now: Date) {
  if (!ids.length) return;
  await tx.emailDeliveryAttempt.updateMany({
    where: { deliveryId: { in: ids } },
    data: { responseJson: Prisma.DbNull, errorMessage: null },
  });
  // The link that was opened stays, because newsletter totals count it.
  await tx.$executeRaw`
    UPDATE "EmailEvent" SET "metadataJson" = jsonb_build_object('url', "metadataJson"->'url')
    WHERE "deliveryId" = ANY(${ids}) AND "metadataJson" IS NOT NULL`;
  await tx.emailDelivery.updateMany({
    where: { id: { in: ids } },
    data: {
      subject: "[deleted]",
      payloadJson: {},
      metadataJson: Prisma.DbNull,
      lastError: null,
      resolutionNote: null,
      retryable: false,
      nextRetryAt: null,
    },
  });
  // Nothing is left to send, so these must never be tried again.
  await tx.emailDelivery.updateMany({
    where: { id: { in: ids }, resolvedAt: null, status: { not: "sent" } },
    data: { resolvedAt: now, resolutionCode: "content_deleted" },
  });
}

/** Health answers and exercise clearance. What a claim needs must already have been copied. */
export async function deleteHealthInformation(tx: Tx, userId: string) {
  // Revisions and conditions go with the profile.
  await tx.healthProfile.deleteMany({ where: { userId } });
  await tx.offeringClearance.deleteMany({ where: { userId } });
  // Changes that Shruti made to someone's answers were logged with the answers.
  await tx.adminActionLog.updateMany({
    where: { targetId: userId, actionType: "member_health_profile_updated" },
    data: { oldValueJson: Prisma.DbNull, newValueJson: Prisma.DbNull },
  });
  await tx.contactSubmission.updateMany({ where: { userId }, data: { conditions: null } });
  // They're asked for consent again if they come back.
  await tx.user.update({
    where: { id: userId },
    data: {
      hasConsentedToHealthData: false,
      acceptedHealthDataConsentVersion: null,
      healthDataConsentedAt: null,
    },
  });
}

/** The parts of a deleted account that were kept for 6 months before the newer rules. */
export async function deleteRetainedRecords(tx: Tx, userId: string) {
  await deleteHealthInformation(tx, userId);
  await tx.acceptanceEvent.deleteMany({ where: { userId } });
  await tx.consentChoice.deleteMany({ where: { userId } });
  await tx.healthCounted.deleteMany({ where: { userId } });
  await tx.guestAcceptanceEvent.deleteMany({ where: { purchaserEmail: anonymisedEmail(userId) } });
  await tx.user.update({
    where: { id: userId },
    data: {
      hasAgreedToTerms: false,
      hasAgreedToHealth: false,
      termsAgreedAt: null,
      healthAgreedAt: null,
      acceptedTermsVersion: null,
      acceptedHealthWaiverVersion: null,
    },
  });
}

async function eraseBookings(tx: Tx, userId: string, email: Prisma.StringFilter, now: Date) {
  const replacementEmail = anonymisedEmail(userId);
  // An account on the booking decides whose details they are. Email is used only without one.
  const theirs = <K extends string, E extends string>(account: K, address: E) =>
    ({ OR: [{ [account]: userId }, { [account]: null, [address]: email }] }) as {
      OR: Array<Record<string, unknown>>;
    };

  await tx.retreatBooking.updateMany({
    where: theirs("purchaserUserId", "purchaserEmail") as Prisma.RetreatBookingWhereInput,
    data: {
      purchaserFirstName: "Deleted",
      purchaserLastName: "User",
      purchaserEmail: replacementEmail,
      balancePaymentUrlToken: null,
    },
  });
  await tx.retreatBooking.updateMany({
    where: theirs("attendeeUserId", "attendeeEmail") as Prisma.RetreatBookingWhereInput,
    data: {
      attendeeFirstName: "Deleted",
      attendeeLastName: "User",
      attendeeEmail: replacementEmail,
      phone: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      dietaryRequirements: null,
      medicalConditions: null,
      mobilityNeeds: null,
    },
  });
  await tx.retreatBooking.updateMany({
    where: { guestTwoEmail: email },
    data: {
      guestTwoFirstName: null,
      guestTwoLastName: null,
      guestTwoEmail: null,
      guestTwoDietaryRequirements: null,
    },
  });
  await tx.retreatAttendee.updateMany({
    where: theirs("userId", "email") as Prisma.RetreatAttendeeWhereInput,
    data: {
      firstName: "Deleted",
      lastName: "User",
      displayName: "Deleted User",
      email: replacementEmail,
      claimToken: null,
      dietaryRequirements: null,
      mobilityNeeds: null,
      phone: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      practicalConfirmedAt: null,
    },
  });
  await tx.retreatOnlineAccessEntitlement.updateMany({
    where: theirs("userId", "attendeeEmail") as Prisma.RetreatOnlineAccessEntitlementWhereInput,
    data: {
      attendeeEmail: replacementEmail,
      liveAccessEnabled: false,
      replayAccessEnabled: false,
    },
  });
  const request = theirs("requestedByUserId", "requestedByEmail");
  const cleared = { requestedByEmail: replacementEmail, reason: null, adminDecisionReason: null };
  await tx.retreatCancellationRequest.updateMany({
    where: request as Prisma.RetreatCancellationRequestWhereInput,
    data: cleared,
  });
  await tx.giftCancellationRequest.updateMany({
    where: request as Prisma.GiftCancellationRequestWhereInput,
    data: cleared,
  });

  await tx.giftPurchase.updateMany({
    where: theirs("purchaserUserId", "purchaserEmail") as Prisma.GiftPurchaseWhereInput,
    data: {
      purchaserFirstName: "Deleted",
      purchaserLastName: "User",
      purchaserEmail: replacementEmail,
      recipientMessage: null,
    },
  });
  await tx.giftPurchase.updateMany({
    where: { recipientEmail: email },
    data: {
      recipientFirstName: "Deleted",
      recipientLastName: "User",
      recipientEmail: replacementEmail,
      recipientMessage: null,
    },
  });
  await tx.guestAcceptanceEvent.updateMany({
    where: { purchaserEmail: email },
    data: { purchaserEmail: replacementEmail, metadataJson: Prisma.DbNull },
  });

  await tx.replayEntitlement.deleteMany({ where: { userId } });
  await tx.retreatLiveAttendance.deleteMany({ where: { userId } });
  await tx.retreatLiveChatMessage.deleteMany({ where: { senderUserId: userId } });
  // People may mention their health in a question, so none of the text is kept.
  await tx.workshopQuestion.deleteMany({ where: { askerUserId: userId } });

  await tx.coachingClientProfile.updateMany({
    where: { userId, status: { not: "completed" } },
    data: { status: "completed", completedAt: now },
  });
}

async function eraseMessages(
  tx: Tx,
  userId: string,
  address: string,
  reason: DeletionReason,
  now: Date
) {
  const replacementEmail = anonymisedEmail(userId);
  const email = { equals: address, mode: "insensitive" as const };

  const applications: Prisma.CoachingApplicationWhereInput = {
    OR: [{ userId }, { userId: null, applicantEmail: email }],
  };
  await tx.coachingApplication.updateMany({
    where: { ...applications, status: { notIn: ["declined", "withdrawn", "converted"] } },
    data: { status: "withdrawn" },
  });
  await tx.coachingApplication.updateMany({
    where: applications,
    data: {
      applicantName: "Deleted User",
      applicantFirstName: "Deleted",
      applicantLastName: "User",
      applicantEmail: replacementEmail,
      answersJson: {},
      adminNotes: null,
      decisionReason: null,
      enquiryConsentText: null,
      consultationNotes: null,
    },
  });
  await tx.coachingClientProfile.updateMany({
    where: { userId },
    data: { latestCoachResponseSummary: null, onboardingChecklistJson: Prisma.DbNull },
  });
  await tx.coachingPackageChangeRequest.updateMany({ where: { userId }, data: { note: null } });

  await tx.contactSubmission.updateMany({
    where: { OR: [{ userId }, { userId: null, email }] },
    data: {
      firstName: "Deleted",
      lastName: "User",
      email: replacementEmail,
      conditions: null,
      howFound: null,
      message: "[deleted]",
    },
  });

  // Notices sent to Shruti about them hold their details too.
  const deliveries = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "EmailDelivery"
    WHERE "userId" = ${userId}
       OR lower("toEmail") = lower(${address})
       OR position(lower(${address}) in lower("payloadJson"::text)) > 0`;
  await redactEmailRecords(
    tx,
    deliveries.map(({ id }) => id),
    now
  );
  await tx.emailDelivery.updateMany({
    where: { toEmail: email },
    data: { toEmail: replacementEmail },
  });
  // Some event IDs are made from the address.
  await tx.$executeRaw`
    UPDATE "EmailEvent"
    SET "email" = ${replacementEmail}, "providerEventId" = 'deleted:' || "id",
        "metadataJson" = jsonb_build_object('url', "metadataJson"->'url')
    WHERE lower("email") = lower(${address})`;

  const subscriber: Prisma.NewsletterSubscriberWhereInput = { OR: [{ userId }, { email }] };
  if (reason === "inactivity") {
    // They didn't ask to leave the newsletter, and it doesn't need an account.
    await tx.newsletterSubscriber.updateMany({ where: subscriber, data: { userId: null } });
  } else {
    // At most two rows: one linked to the account and one only sharing the address.
    for (const { id } of await tx.newsletterSubscriber.findMany({
      where: subscriber,
      select: { id: true },
    }))
      await tx.newsletterSubscriber.update({
        where: { id },
        data: {
          email: `deleted+${id}@redacted.invalid`,
          firstName: null,
          status: "unsubscribed",
          unsubscribedAt: now,
          verificationTokenHash: null,
        },
      });
  }
}

async function addOutsideTasks(
  tx: Tx,
  user: { id: string; name: string | null; email: string },
  hasLiveSubscription: boolean
) {
  const coaching = await tx.coachingClientProfile.findUnique({
    where: { userId: user.id },
    select: { everfitConnectionStatus: true },
  });
  const contact = { name: user.name, email: user.email };
  if (coaching && coaching.everfitConnectionStatus !== "not_started")
    await tx.outsideDeletionTask.create({
      data: { ...contact, service: "Everfit", instruction: "Delete this client in Everfit." },
    });
  if (hasLiveSubscription)
    await tx.outsideDeletionTask.create({
      data: {
        ...contact,
        service: "Stripe",
        instruction:
          "Cancel this person's coaching subscription, or they will carry on being charged.",
      },
    });
}

/** Thrown when something changed since the account was chosen for deletion. */
export class EraseStopped extends Error {}

/**
 * Deletes an account. The only way this happens, whoever or whatever asked for it.
 *
 * The user row stays without any personal details, because payments and comments point to it.
 */
export async function eraseAccount(
  userId: string,
  options: {
    reason: DeletionReason;
    now?: Date;
    /** For an account that a restored backup brought back. It was already decided, and is listed. */
    repeat?: boolean;
    /** Runs in the same transaction, so that it's undone if the deletion fails. */
    alsoDo?: (tx: Tx) => Promise<unknown>;
  }
) {
  const { reason, now = new Date(), repeat = false, alsoDo } = options;
  const listed = { accountId: userId, reason };
  const rulesOn = areDeletionRulesOn();
  if (rulesOn) assertDeletionRulesReady();

  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.deletedAt) throw new EraseStopped("This account has already been deleted");
  if (await findAccountHold(userId, now)) throw new EraseStopped("There is a legal hold");

  // The copy for a claim comes first. If it fails, nothing is deleted.
  if (env.PARTICIPATION_RECORDS === "on")
    await captureParticipation({ now, only: { userId, email: user.email } });
  if (!repeat) await addToDeletionList(listed, now);

  try {
    await db.$transaction(
      async (tx) => {
        // Waits for anything else changing this account, then checks again.
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
        const current = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (current.deletedAt) throw new EraseStopped("This account has already been deleted");
        if (current.email !== user.email) throw new EraseStopped("Their email address changed");
        if (await findAccountHold(userId, now, tx)) throw new EraseStopped("There is a legal hold");
        const activity = await getActivity(userId, now, tx);
        if (
          !repeat &&
          reason === "inactivity" &&
          addMonths(activity.activeUntil, RETENTION.accountMonths) > now
        )
          throw new EraseStopped("They have been active");

        await addOutsideTasks(
          tx,
          {
            id: userId,
            name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name,
            email: user.email,
          },
          activity.hasLiveSubscription
        );

        const email = { equals: user.email, mode: "insensitive" as const };
        await tx.session.deleteMany({ where: { userId } });
        // Otherwise "Continue with Google" would open the deleted account.
        await tx.account.deleteMany({ where: { userId } });
        await tx.authChallenge.deleteMany({ where: { OR: [{ userId }, { email }] } });
        await tx.verificationToken.deleteMany({ where: { identifier: email } });
        await tx.inactivityNotice.deleteMany({ where: { userId } });
        await eraseBookings(tx, userId, email, now);
        await eraseMessages(tx, userId, user.email, reason, now);
        await tx.blogReaction.deleteMany({ where: { userId } });
        // Coaching that was still open ends today, which starts the time its record is kept.
        await tx.participationRecord.updateMany({
          where: { type: "activity", endsAt: null, person: { userId } },
          data: { endsAt: now },
        });
        // Downloads hold a full copy of everything.
        await tx.privacyRequest.updateMany({
          where: { userId, type: "export" },
          data: { summaryJson: Prisma.DbNull },
        });
        await tx.userLifecycleEvent.updateMany({
          where: { userId },
          data: { payloadJson: Prisma.DbNull },
        });
        await tx.adminActionLog.updateMany({
          where: { targetType: "user", targetId: userId },
          data: {
            oldValueJson: Prisma.DbNull,
            newValueJson: Prisma.DbNull,
            metadataJson: Prisma.DbNull,
            reason: null,
          },
        });
        if (rulesOn) await deleteRetainedRecords(tx, userId);

        await tx.user.update({
          where: { id: userId },
          data: {
            firstName: null,
            lastName: null,
            name: "Deleted User",
            email: anonymisedEmail(userId),
            pendingEmail: null,
            emailVerified: null,
            deletedAt: now,
            image: null,
            dob: null,
            gender: null,
            ethnicity: null,
            heardAboutSource: null,
            heardAboutDetail: null,
            adminNotes: null,
            instructorProfileEntryId: null,
            isCoachingClient: false,
          },
        });
        await tx.deletionLog.create({
          data: { rule: `account_${reason}`, count: 1, accountId: userId },
        });
        await alsoDo?.(tx);
      },
      { timeout: 30_000, maxWait: 10_000 }
    );
  } catch (error) {
    if (!repeat) {
      // Still here, so a restore mustn't delete it. Someone else may have just deleted it, though.
      const tidy = async () => {
        const after = await db.user.findUnique({
          where: { id: userId },
          select: { deletedAt: true },
        });
        if (!after?.deletedAt) await removeFromDeletionList(listed);
      };
      await tidy().catch((listError) =>
        console.error(`[privacy] check ${userId} on the deletion list by hand`, listError)
      );
    }
    throw error;
  }
}
