import { db } from "@/lib/db";
import { getHeldPeople } from "@/lib/privacy/holds";
import { recordUserLifecycleEvent } from "@/lib/user-lifecycle";

const DEFAULT_RETENTION_MONTHS = 6;

function subtractMonths(date: Date, months: number) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() - months);
  return next;
}

export async function processHealthDataRetention(now = new Date()) {
  const cutoff = subtractMonths(now, DEFAULT_RETENTION_MONTHS);
  const held = await getHeldPeople(now);
  const heldRows = {
    userId: { in: held.userIds },
    email: { in: held.emails, mode: "insensitive" as const },
  };
  const profiles = await db.healthProfile.findMany({
    include: {
      user: {
        select: { id: true, email: true, deletedAt: true },
      },
      revisions: {
        select: { id: true },
      },
    },
  });

  let deletedProfiles = 0;
  let clearedRetreatBookings = 0;
  let clearedUnsuccessfulCoachingEnquiries = 0;
  let purgedDeletedUsers = 0;
  let purgedAcceptanceEvents = 0;

  for (const profile of profiles) {
    if (held.includes({ userId: profile.user.id, email: profile.user.email })) {
      continue;
    }
    if (profile.user.deletedAt) {
      continue;
    }

    if (profile.lastUpdatedAt > cutoff) {
      continue;
    }

    await db.$transaction(async (tx) => {
      await tx.healthProfileRevision.deleteMany({
        where: { profileId: profile.id },
      });
      await tx.healthConditionSelection.deleteMany({
        where: { profileId: profile.id },
      });
      await tx.healthProfile.delete({
        where: { id: profile.id },
      });
      deletedProfiles += 1;
    });
  }

  // Found first, because a "not in" test would also leave out people without an account.
  const [heldBookings, heldAttendees, heldEnquiries] = await Promise.all([
    db.retreatBooking.findMany({
      where: {
        OR: [
          { purchaserUserId: heldRows.userId },
          { attendeeUserId: heldRows.userId },
          { purchaserEmail: heldRows.email },
          { attendeeEmail: heldRows.email },
          { guestTwoEmail: heldRows.email },
          { attendees: { some: { OR: [{ userId: heldRows.userId }, { email: heldRows.email }] } } },
        ],
      },
      select: { id: true },
    }),
    db.retreatAttendee.findMany({
      where: { OR: [{ userId: heldRows.userId }, { email: heldRows.email }] },
      select: { id: true },
    }),
    db.coachingApplication.findMany({
      where: { OR: [{ userId: heldRows.userId }, { applicantEmail: heldRows.email }] },
      select: { id: true },
    }),
  ]);
  const ids = (rows: Array<{ id: string }>) => rows.map(({ id }) => id);

  const retreatDates = await db.retreatDate.findMany({
    where: {
      endsAt: {
        lte: cutoff,
      },
    },
    select: { id: true },
  });
  for (const retreatDate of retreatDates) {
    const updated = await db.retreatBooking.updateMany({
      where: {
        retreatDateId: retreatDate.id,
        id: { notIn: ids(heldBookings) },
      },
      data: {
        dietaryRequirements: null,
        medicalConditions: null,
        mobilityNeeds: null,
        guestTwoDietaryRequirements: null,
      },
    });
    clearedRetreatBookings += updated.count;
    await db.retreatAttendee.updateMany({
      where: {
        booking: { retreatDateId: retreatDate.id },
        id: { notIn: ids(heldAttendees) },
      },
      data: {
        dietaryRequirements: null,
        mobilityNeeds: null,
        phone: null,
        emergencyContactName: null,
        emergencyContactPhone: null,
        practicalConfirmedAt: null,
      },
    });
  }

  const unsuccessfulEnquiries = await db.coachingApplication.updateMany({
    where: {
      status: { in: ["declined", "withdrawn"] },
      updatedAt: { lte: cutoff },
      id: { notIn: ids(heldEnquiries) },
    },
    data: {
      answersJson: {},
      adminNotes: null,
      decisionReason: null,
      consultationNotes: null,
    },
  });
  clearedUnsuccessfulCoachingEnquiries = unsuccessfulEnquiries.count;

  const deletedUsers = await db.user.findMany({
    where: {
      deletedAt: {
        lte: cutoff,
      },
      id: { notIn: held.userIds },
    },
    select: {
      id: true,
      deletedAt: true,
    },
  });

  for (const user of deletedUsers) {
    const purgeResult = await db.$transaction(async (tx) => {
      const acceptanceEvents = await tx.acceptanceEvent.deleteMany({
        where: { userId: user.id },
      });

      await tx.healthProfileRevision.deleteMany({
        where: {
          profile: {
            userId: user.id,
          },
        },
      });
      await tx.healthConditionSelection.deleteMany({
        where: {
          profile: {
            userId: user.id,
          },
        },
      });
      const profiles = await tx.healthProfile.deleteMany({
        where: { userId: user.id },
      });

      return {
        acceptanceEvents: acceptanceEvents.count,
        profiles: profiles.count,
      };
    });

    purgedDeletedUsers += 1;
    purgedAcceptanceEvents += purgeResult.acceptanceEvents;
    deletedProfiles += purgeResult.profiles;

    await recordUserLifecycleEvent({
      eventType: "user_retention_purged",
      userId: user.id,
      payload: {
        deletedAt: user.deletedAt?.toISOString() || null,
        purgedAt: now.toISOString(),
        acceptanceEventsDeleted: purgeResult.acceptanceEvents,
        healthProfilesDeleted: purgeResult.profiles,
      },
    }).catch(() => null);
  }

  return {
    retentionMonths: DEFAULT_RETENTION_MONTHS,
    deletedProfiles,
    clearedRetreatBookings,
    clearedUnsuccessfulCoachingEnquiries,
    purgedDeletedUsers,
    purgedAcceptanceEvents,
  };
}
