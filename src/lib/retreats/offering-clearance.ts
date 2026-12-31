import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { canManageRetreatDate } from "@/lib/authz/access";
import { getHealthProfile } from "@/lib/health/health-service";
import {
  getAcceptanceRequirementStates,
  getPhysicalServiceAcceptanceRequirements,
  recordAcknowledgedAcceptances,
} from "@/lib/legal/acceptance-service";
import { currentClearanceStatus, exerciseCleared } from "./clearance-policy";
import { appNow } from "@/lib/testing/clock";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { AcceptanceType, type ExerciseClearanceStatus } from "@prisma/client";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { eventNotice } from "@/lib/retreats/event-emails";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";

const confirmationSchema = z.object({
  healthConfirmed: z.literal(true),
  healthRevision: z.string(),
  agreementVersion: z.string(),
  acceptances: z.array(
    z.object({
      type: z.nativeEnum(AcceptanceType),
      policyVersionId: z.string(),
      version: z.string(),
      acknowledged: z.literal(true),
    })
  ),
});
const reviewSchema = z.object({
  entries: z
    .array(z.object({ id: z.string(), healthRevision: z.string() }))
    .min(1)
    .max(100),
  status: z.enum(["cleared", "cleared_with_considerations", "not_cleared"]),
  considerations: z.string().max(3000).default(""),
});

async function participantBooking(userId: string, bookingId: string) {
  const booking = await db.retreatBooking.findFirst({
    where: {
      id: bookingId,
      bookingStatus: { in: ["deposit_paid", "balance_due", "paid_in_full"] },
      OR: [{ attendeeUserId: userId }, { attendees: { some: { userId } } }],
    },
    include: { retreatDate: true },
  });
  if (!booking) throw new Error("NOT_FOUND");
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { emailVerified: true, deletedAt: true },
  });
  if (!user?.emailVerified || user.deletedAt) throw new Error("FORBIDDEN");
  return booking;
}
export async function eventClearanceState(userId: string, retreatDateId: string) {
  const event = await db.retreatDate.findUniqueOrThrow({
    where: { id: retreatDateId },
    select: { requiresOfferingClearance: true },
  });
  if (!event.requiresOfferingClearance)
    return { required: false, status: "cleared" as const, canExercise: true };
  const [health, clearance] = await Promise.all([
    db.healthProfile.findUnique({ where: { userId } }),
    db.offeringClearance.findUnique({
      where: { userId_offeringKey: { userId, offeringKey: `event:${retreatDateId}` } },
    }),
  ]);
  const status = currentClearanceStatus(clearance, health?.lastUpdatedAt.toISOString() || null);
  return {
    required: true,
    status,
    canExercise: exerciseCleared(status) && !health?.reviewRequestedAt,
  };
}
/** The same answer for many people at once. Null when the event needs no clearance. */
export async function getEventClearanceStatuses(
  retreatDateId: string,
  userIds: string[]
): Promise<Map<string, ExerciseClearanceStatus> | null> {
  const event = await db.retreatDate.findUniqueOrThrow({
    where: { id: retreatDateId },
    select: { requiresOfferingClearance: true },
  });
  if (!event.requiresOfferingClearance) return null;
  const [profiles, clearances] = await Promise.all([
    db.healthProfile.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, lastUpdatedAt: true, reviewRequestedAt: true },
    }),
    db.offeringClearance.findMany({
      where: { offeringKey: `event:${retreatDateId}`, userId: { in: userIds } },
    }),
  ]);
  const profileFor = new Map(profiles.map((profile) => [profile.userId, profile]));
  const clearanceFor = new Map(clearances.map((clearance) => [clearance.userId, clearance]));
  return new Map(
    userIds.map((userId) => {
      const profile = profileFor.get(userId);
      return [
        userId,
        profile?.reviewRequestedAt
          ? "pending_confirmation"
          : currentClearanceStatus(
              clearanceFor.get(userId) || null,
              profile?.lastUpdatedAt.toISOString() || null
            ),
      ];
    })
  );
}
export async function assertEventExerciseClearance(userId: string, retreatDateId: string) {
  if (!(await eventClearanceState(userId, retreatDateId)).canExercise)
    throw new Error("EXERCISE_CLEARANCE_REQUIRED");
}
export async function getEventOnboarding(userId: string, bookingId: string) {
  const b = await participantBooking(userId, bookingId);
  const [health, state, agreements] = await Promise.all([
    getHealthProfile(userId),
    eventClearanceState(userId, b.retreatDateId),
    getAcceptanceRequirementStates(
      userId,
      getPhysicalServiceAcceptanceRequirements("event_onboarding")
    ),
  ]);
  const profile = await db.healthProfile.findUnique({ where: { userId } });
  return {
    title: b.retreatDate.retreatTitleSnapshot,
    status: state.status,
    required: state.required,
    health,
    healthRevision: profile?.lastUpdatedAt.toISOString() || null,
    agreementVersion: "1",
    refundWording:
      "Your booking terms and cancellation policy remain available in your booking details.",
    agreements,
  };
}
export async function confirmEventHealth(userId: string, bookingId: string, raw: unknown) {
  const b = await participantBooking(userId, bookingId);
  const input = confirmationSchema.parse(raw);
  await recordAcknowledgedAcceptances({
    userId,
    surface: "event_onboarding",
    acceptances: input.acceptances,
  });
  const { clearance, needsReview } = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "HealthProfile" WHERE "userId" = ${userId} FOR UPDATE`;
    const profile = await tx.healthProfile.findUnique({ where: { userId } });
    if (!profile || profile.lastUpdatedAt.toISOString() !== input.healthRevision)
      throw new Error("HEALTH_REVISION_CHANGED");
    const key = { userId, offeringKey: `event:${b.retreatDateId}` };
    const existing = await tx.offeringClearance.findUnique({ where: { userId_offeringKey: key } });
    // Confirming the same information again must not undo a decision already made about it.
    const unchanged =
      existing?.confirmedAt &&
      existing.healthRevision === input.healthRevision &&
      !profile.reviewRequestedAt;
    if (existing?.reviewedAt && unchanged)
      return {
        clearance: await tx.offeringClearance.update({
          where: { id: existing.id },
          data: { confirmedAt: appNow() },
        }),
        needsReview: false,
      };
    const data = {
      healthRevision: input.healthRevision,
      confirmedAt: appNow(),
      status:
        profile.declarationStatus === "context_declared"
          ? ("pending_review" as const)
          : ("ready" as const),
    };
    await tx.healthProfile.update({
      where: { userId },
      data: { lastConfirmedAt: appNow(), reviewRequestedAt: null },
    });
    return {
      clearance: await tx.offeringClearance.upsert({
        where: { userId_offeringKey: key },
        create: { ...key, ...data },
        update: { ...data, reviewerId: null, reviewedAt: null, considerations: "" },
      }),
      needsReview: !unchanged,
    };
  });
  // Nobody can take part until they are cleared, so Shruti hears about each one. The confirmation
  // is already saved, and the admin home lists everyone waiting if this email fails.
  if (needsReview && b.retreatDate.requiresOfferingClearance)
    await sendClearanceReadyEmail(userId, b.retreatDate).catch((error) =>
      console.error("Could not tell the coach a health check is ready", error)
    );
  return clearance;
}

async function sendClearanceReadyEmail(
  userId: string,
  event: { id: string; retreatTitleSnapshot: string }
) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { firstName: true, lastName: true, email: true },
  });
  const name = `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email;
  await sendRetreatOperationalEmail(
    eventNotice({
      subject: `Health check to review: ${event.retreatTitleSnapshot}`,
      heading: "A health check is ready for you",
      paragraphs: [
        `${name} has finished their health check for ${event.retreatTitleSnapshot}. They can't take part until you've reviewed it.`,
      ],
      button: {
        label: "Review health checks",
        url: buildAbsoluteUrl(`/admin/retreats/${event.id}/clearance`),
      },
      templateKey: "event-clearance-ready",
      metadata: { retreatDateId: event.id },
    })
  );
}

/** Tells someone the outcome. It never says why, because email isn't a safe place for health details. */
async function sendClearanceDecisionEmail(
  retreatDateId: string,
  userId: string,
  canTakePart: boolean
) {
  const booking = await db.retreatBooking.findFirst({
    where: {
      retreatDateId,
      bookingStatus: { in: ["deposit_paid", "balance_due", "paid_in_full"] },
      retreatDate: { status: { not: "cancelled" }, endsAt: { gt: appNow() } },
      OR: [{ attendeeUserId: userId }, { attendees: { some: { userId } } }],
    },
    include: { retreatDate: { select: { retreatTitleSnapshot: true } } },
  });
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, firstName: true, deletedAt: true },
  });
  if (!booking || !user || user.deletedAt) return;
  const title = booking.retreatDate.retreatTitleSnapshot;
  await sendPostmarkReactEmail({
    to: user.email,
    ...eventNotice({
      subject: canTakePart ? `You're ready for ${title}` : `Before you join ${title}`,
      heading: canTakePart ? "Your health check is done" : "Let's talk before you take part",
      greeting: user.firstName || "there",
      paragraphs: canTakePart
        ? [
            `I've reviewed your health check for ${title}, and you're all set to take part.`,
            "If anything about your health changes before then, please update it in My Studio so I can take another look.",
          ]
        : [
            `I've looked at your health check for ${title}, and I'd like to talk to you before you take part.`,
            "Please reply to this email and we'll find a time.",
          ],
      button: {
        label: "View your booking",
        url: buildAbsoluteUrl(`/dashboard/retreats/${booking.id}`),
      },
      signOff: true,
      templateKey: "event-clearance-decision",
      metadata: { retreatDateId, bookingId: booking.id },
    }),
  });
}
export async function getEventClearanceReviews(actorId: string, id: string) {
  if (!(await canManageRetreatDate(actorId, id))) throw new Error("FORBIDDEN");
  return db.offeringClearance.findMany({
    where: { offeringKey: `event:${id}` },
    include: {
      user: {
        select: {
          firstName: true,
          lastName: true,
          healthProfile: { include: { selections: true } },
        },
      },
    },
  });
}
export async function reviewEventHealth(actorId: string, id: string, raw: unknown) {
  z.string().min(1).parse(id);
  if (!(await canManageRetreatDate(actorId, id))) throw new Error("FORBIDDEN");
  const offeringKey = `event:${id}`;
  const input = reviewSchema.parse(raw);
  if (input.entries.length > 1 && input.status !== "cleared")
    throw new Error("INDIVIDUAL_REVIEW_REQUIRED");
  const results: { id: string; cleared: boolean; reason?: string }[] = [];
  const decided: string[] = [];
  for (const entry of input.entries) {
    const result = await db.$transaction(async (tx) => {
      const clearance = await tx.offeringClearance.findFirst({
        where: { id: entry.id, offeringKey },
      });
      if (!clearance) return { id: entry.id, cleared: false, reason: "Not found" };
      await tx.$queryRaw`SELECT id FROM "HealthProfile" WHERE "userId" = ${clearance.userId} FOR UPDATE`;
      const current = await tx.offeringClearance.findUniqueOrThrow({ where: { id: entry.id } });
      const health = await tx.healthProfile.findUnique({ where: { userId: current.userId } });
      if (
        !health ||
        health.reviewRequestedAt ||
        health.lastUpdatedAt.toISOString() !== entry.healthRevision ||
        current.healthRevision !== entry.healthRevision ||
        !current.confirmedAt
      )
        return {
          id: entry.id,
          cleared: false,
          reason: "Health information changed; participant confirmation is required",
        };
      if (
        input.entries.length > 1 &&
        (current.status !== "ready" || health.declarationStatus === "context_declared")
      )
        return { id: entry.id, cleared: false, reason: "Individual review required" };
      // Editing notes on a decision already made isn't news to the attendee.
      if (!current.reviewedAt || exerciseCleared(current.status) !== exerciseCleared(input.status))
        decided.push(current.userId);
      await tx.offeringClearance.update({
        where: { id: entry.id },
        data: {
          status: input.status,
          reviewerId: actorId,
          reviewedAt: appNow(),
          considerations: input.considerations,
        },
      });
      await createAdminActionLog(
        {
          actorUserId: actorId,
          actionType: "event_clearance_reviewed",
          targetType: "offering_clearance",
          targetId: entry.id,
          newValueJson: {
            status: input.status,
            healthRevision: entry.healthRevision,
            batch: input.entries.length > 1,
          },
        },
        tx
      );
      return { id: entry.id, cleared: true };
    });
    results.push(result);
  }
  for (let index = 0; index < decided.length; index += 10)
    for (const outcome of await Promise.allSettled(
      decided
        .slice(index, index + 10)
        .map((userId) => sendClearanceDecisionEmail(id, userId, exerciseCleared(input.status)))
    ))
      if (outcome.status === "rejected")
        console.error("Could not email a clearance decision", outcome.reason);
  return results;
}
