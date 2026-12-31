import "server-only";

import { AcceptanceType } from "@prisma/client";
import { db } from "@/lib/db";
import { needsExerciseChecks } from "@/lib/retreats/educational-settings";
import { needsHealthDeclarationReview } from "@/lib/health/health-service";
import {
  getAcceptanceRequirementStates,
  getPhysicalServiceAcceptanceRequirements,
} from "@/lib/legal/acceptance-service";

export type WorkshopSetupMissingItem =
  | "verified_email"
  | "name"
  | "date_of_birth"
  | "health_profile"
  | "terms"
  | "health_waiver"
  | "health_data";

export type WorkshopSetupState = {
  complete: boolean;
  /** False for an educational workshop without exercise, which needs no health information. */
  exerciseChecks: boolean;
  missing: WorkshopSetupMissingItem[];
  profile: {
    firstName: string;
    lastName: string;
    email: string;
    dob: string;
  };
};

const acceptanceMissingItem: Partial<Record<AcceptanceType, WorkshopSetupMissingItem>> = {
  [AcceptanceType.terms]: "terms",
  [AcceptanceType.health_waiver]: "health_waiver",
  [AcceptanceType.health_data]: "health_data",
};

export async function getWorkshopSetupState(
  userId: string,
  options: { requireHealthConfirmation?: boolean; exerciseChecks?: boolean } = {}
): Promise<WorkshopSetupState> {
  const exerciseChecks = options.exerciseChecks ?? true;
  const [user, acceptanceStates] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: {
        firstName: true,
        lastName: true,
        email: true,
        emailVerified: true,
        dob: true,
        healthProfile: {
          select: { declarationStatus: true, lastConfirmedAt: true, reviewRequestedAt: true },
        },
      },
    }),
    getAcceptanceRequirementStates(
      userId,
      getPhysicalServiceAcceptanceRequirements("online_workshop_setup", { exerciseChecks })
    ),
  ]);
  if (!user) throw new Error("USER_NOT_FOUND");

  const missing: WorkshopSetupMissingItem[] = [];
  if (!user.emailVerified) missing.push("verified_email");
  if (!user.firstName?.trim() || !user.lastName?.trim()) missing.push("name");
  if (exerciseChecks && !user.dob) missing.push("date_of_birth");
  if (
    exerciseChecks &&
    options.requireHealthConfirmation &&
    (!user.healthProfile ||
      user.healthProfile.reviewRequestedAt ||
      needsHealthDeclarationReview(user.healthProfile.lastConfirmedAt))
  ) {
    missing.push("health_profile");
  }
  for (const acceptance of acceptanceStates) {
    if (acceptance.isCurrent) continue;
    const item = acceptanceMissingItem[acceptance.type];
    if (item) missing.push(item);
  }

  return {
    complete: missing.length === 0,
    exerciseChecks,
    missing,
    profile: {
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      email: user.email,
      dob: user.dob?.toISOString().slice(0, 10) || "",
    },
  };
}

export async function getWorkshopBookingSetupState(bookingId: string, userId: string) {
  const booking = await db.retreatBooking.findFirst({
    where: {
      id: bookingId,
      retreatDate: { retreatType: "online" },
      OR: [
        { attendees: { some: { userId, status: "claimed" } } },
        { attendeeUserId: userId },
        { attendeeUserId: null, purchaserUserId: userId, giftPurchaseId: null },
      ],
    },
    select: {
      id: true,
      attendeeUserId: true,
      purchaserUserId: true,
      retreatDate: {
        select: {
          retreatTitleSnapshot: true,
          startsAt: true,
          timezone: true,
          educationalFeatures: true,
          requiresOfferingClearance: true,
        },
      },
    },
  });
  if (!booking) throw new Error("NOT_FOUND");

  if (!booking.attendeeUserId && booking.purchaserUserId === userId) {
    await db.retreatBooking.update({
      where: { id: booking.id },
      data: { attendeeUserId: userId },
    });
  }

  return {
    bookingId: booking.id,
    title: booking.retreatDate.retreatTitleSnapshot,
    startsAt: booking.retreatDate.startsAt.toISOString(),
    timezone: booking.retreatDate.timezone,
    setup: await getWorkshopSetupState(userId, {
      exerciseChecks: needsExerciseChecks(booking.retreatDate),
    }),
  };
}
