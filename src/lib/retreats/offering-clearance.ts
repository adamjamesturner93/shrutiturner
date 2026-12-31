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
import { AcceptanceType } from "@prisma/client";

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
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "HealthProfile" WHERE "userId" = ${userId} FOR UPDATE`;
    const profile = await tx.healthProfile.findUnique({ where: { userId } });
    if (!profile || profile.lastUpdatedAt.toISOString() !== input.healthRevision)
      throw new Error("HEALTH_REVISION_CHANGED");
    const key = { userId, offeringKey: `event:${b.retreatDateId}` };
    const existing = await tx.offeringClearance.findUnique({ where: { userId_offeringKey: key } });
    // Confirming the same information again must not undo a decision already made about it.
    if (
      existing?.reviewedAt &&
      existing.healthRevision === input.healthRevision &&
      !profile.reviewRequestedAt
    )
      return tx.offeringClearance.update({
        where: { id: existing.id },
        data: { confirmedAt: appNow() },
      });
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
    return tx.offeringClearance.upsert({
      where: { userId_offeringKey: key },
      create: { ...key, ...data },
      update: { ...data, reviewerId: null, reviewedAt: null, considerations: "" },
    });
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
  return results;
}
