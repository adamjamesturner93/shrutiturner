import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { needsExerciseChecks } from "@/lib/retreats/educational-settings";
import { getWorkshopSetupState } from "@/lib/retreats/workshop-setup";
import { isConfirmedRetreatBooking } from "@/lib/retreats/operations";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import RetreatRegistrationEmail from "@/emails/retreat-registration";

export async function getAttendeeReadiness(
  attendee: {
    userId: string | null;
    email: string;
    claimToken?: string | null;
    practicalConfirmedAt: Date | null;
  },
  residential: boolean,
  exerciseChecks = true
) {
  if (!attendee.userId)
    return {
      complete: false,
      missing: [attendee.email || attendee.claimToken ? "account" : "guest_details"],
    };
  const setup = await getWorkshopSetupState(attendee.userId, {
    requireHealthConfirmation: residential,
    exerciseChecks,
  });
  const missing: string[] = [...setup.missing];
  if (residential && !attendee.practicalConfirmedAt) missing.push("practical_details");
  return { complete: missing.length === 0, missing };
}

// Only a pair whose buyer chose to share the link themselves can be claimed with its token.
function sharesInvitationLink(attendee: {
  isPrimary: boolean;
  claimedAt: Date | null;
  booking: { paymentPlanSnapshotJson?: Prisma.JsonValue; retreatDate: { eventKind: string } };
}) {
  return (
    !attendee.isPrimary &&
    !attendee.claimedAt &&
    attendee.booking.retreatDate.eventKind === "online_workshop" &&
    (attendee.booking.paymentPlanSnapshotJson as { invitationDelivery?: string } | null)
      ?.invitationDelivery === "buyer"
  );
}

async function findOwnAttendee(userId: string, attendeeId: string, claim?: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true, deletedAt: true },
  });
  if (!user || !user.emailVerified || user.deletedAt) throw new Error("NOT_FOUND");
  const attendee = await db.retreatAttendee.findFirst({
    where: {
      id: attendeeId,
      status: { not: "cancelled" },
      OR: [
        { userId },
        { userId: null, email: { equals: user.email, mode: "insensitive" } },
        ...(claim ? [{ userId: null, claimToken: claim }] : []),
      ],
    },
    include: { booking: { include: { retreatDate: true } } },
  });
  const claimsSharedLink =
    attendee &&
    attendee.userId !== userId &&
    attendee.email.toLowerCase() !== user.email.toLowerCase();
  if (
    !attendee ||
    // The buyer already has their own place, so the shared link is only for their guest.
    (claimsSharedLink &&
      (!claim ||
        attendee.claimToken !== claim ||
        !sharesInvitationLink(attendee) ||
        [attendee.booking.purchaserUserId, attendee.booking.attendeeUserId].includes(userId) ||
        [attendee.booking.purchaserEmail, attendee.booking.attendeeEmail].some(
          (email) => email.toLowerCase() === user.email.toLowerCase()
        ))) ||
    !isConfirmedRetreatBooking(attendee.booking.bookingStatus) ||
    attendee.booking.retreatDate.status === "cancelled"
  )
    throw new Error("NOT_FOUND");
  return { ...attendee, claimEmail: claimsSharedLink ? user.email.toLowerCase() : null };
}

export async function getOwnRetreatRegistration(
  userId: string,
  attendeeId: string,
  claim?: string
) {
  const attendee = await findOwnAttendee(userId, attendeeId, claim);
  const setup = await getWorkshopSetupState(userId, {
    requireHealthConfirmation: attendee.booking.retreatDate.retreatType === "in_person",
    exerciseChecks: needsExerciseChecks(attendee.booking.retreatDate),
  });
  return {
    attendeeId: attendee.id,
    bookingId: attendee.bookingId,
    title: attendee.booking.retreatDate.retreatTitleSnapshot,
    startsAt: attendee.booking.retreatDate.startsAt.toISOString(),
    timezone: attendee.booking.retreatDate.timezone,
    residential: attendee.booking.retreatDate.retreatType === "in_person",
    linked: attendee.userId === userId,
    setup,
    practical: {
      phone: attendee.phone || "",
      emergencyContactName: attendee.emergencyContactName || "",
      emergencyContactPhone: attendee.emergencyContactPhone || "",
      dietaryRequirements: attendee.dietaryRequirements || "",
      mobilityNeeds: attendee.mobilityNeeds || "",
    },
    practicalConfirmedAt: attendee.practicalConfirmedAt?.toISOString() || null,
  };
}

export async function saveOwnRetreatRegistration(
  userId: string,
  attendeeId: string,
  input: Record<string, unknown>,
  claim?: string
) {
  const attendee = await findOwnAttendee(userId, attendeeId, claim);
  const residential = attendee.booking.retreatDate.retreatType === "in_person";
  const practical = Object.fromEntries(
    [
      "phone",
      "emergencyContactName",
      "emergencyContactPhone",
      "dietaryRequirements",
      "mobilityNeeds",
    ].map((key) => [
      key,
      typeof input[key] === "string"
        ? input[key]
            .trim()
            .slice(0, key.includes("Requirements") || key === "mobilityNeeds" ? 1000 : 120)
        : "",
    ])
  );
  if (
    residential &&
    (!practical.phone ||
      !practical.emergencyContactName ||
      !practical.emergencyContactPhone ||
      input.confirmed !== true)
  )
    throw new Error("INVALID_REGISTRATION");
  const save = async (client: Pick<Prisma.TransactionClient, "retreatAttendee">) => {
    const saved = await client.retreatAttendee.updateMany({
      where: {
        id: attendee.id,
        status: { not: "cancelled" },
        OR: [
          { userId },
          attendee.claimEmail
            ? { userId: null, claimToken: attendee.claimToken }
            : { userId: null, email: { equals: attendee.email, mode: "insensitive" } },
        ],
        booking: {
          bookingStatus: { in: ["deposit_paid", "balance_due", "paid_in_full"] },
          retreatDate: { status: { not: "cancelled" } },
        },
      },
      data: {
        userId,
        status: "claimed",
        claimedAt: attendee.claimedAt || new Date(),
        claimToken: null,
        ...(attendee.claimEmail ? { email: attendee.claimEmail } : {}),
        ...(residential ? { ...practical, practicalConfirmedAt: new Date() } : {}),
      },
    });
    if (!saved.count) throw new Error("NOT_FOUND");
  };
  if (!attendee.isPrimary && attendee.booking.retreatDate.eventKind === "online_workshop") {
    const { ensureRetreatOnlineAccessEntitlement } = await import("@/lib/retreats/service");
    await db.$transaction(async (tx) => {
      await save(tx);
      await ensureRetreatOnlineAccessEntitlement(
        attendee.bookingId,
        {
          userId,
          email: attendee.claimEmail || attendee.email,
        },
        tx
      );
    });
  } else await save(db);
  return getOwnRetreatRegistration(userId, attendeeId);
}

export async function sendRetreatRegistrationInvitation(
  attendeeId: string,
  options: { retreatDateId?: string; automatic?: boolean } = {}
) {
  const attendee = await db.retreatAttendee.findUnique({
    where: { id: attendeeId },
    include: { booking: { include: { retreatDate: true } } },
  });
  if (
    !attendee ||
    (options.retreatDateId && attendee.booking.retreatDateId !== options.retreatDateId) ||
    !(attendee.email || (sharesInvitationLink(attendee) && attendee.claimToken)) ||
    attendee.status === "cancelled" ||
    !isConfirmedRetreatBooking(attendee.booking.bookingStatus) ||
    ["cancelled", "completed"].includes(attendee.booking.retreatDate.status) ||
    attendee.booking.retreatDate.endsAt <= new Date()
  )
    throw new Error("NOT_FOUND");
  const claimed = await db.retreatAttendee.updateMany({
    where: {
      id: attendee.id,
      ...(options.automatic
        ? { invitationQueuedAt: null }
        : {
            OR: [
              { invitationQueuedAt: null },
              { invitationQueuedAt: { lt: new Date(Date.now() - 60_000) } },
            ],
          }),
    },
    data: { invitationQueuedAt: new Date() },
  });
  if (!claimed.count) return { skipped: true };
  const shareLink = sharesInvitationLink(attendee) && attendee.claimToken;
  const path = `/dashboard/retreats/registration/${attendee.id}${shareLink ? `?claim=${attendee.claimToken}` : ""}`;
  const url = buildAbsoluteUrl(`/login?redirect=${encodeURIComponent(path)}`);
  const title = attendee.booking.retreatDate.retreatTitleSnapshot;
  const guestName = attendee.firstName || "your guest";
  try {
    await sendPostmarkReactEmail({
      to: shareLink ? attendee.booking.purchaserEmail : attendee.email,
      subject: `${shareLink ? `A link to share with ${guestName}` : "Complete your registration"}: ${title}`,
      react: RetreatRegistrationEmail({
        shareWith: shareLink ? guestName : undefined,
        name: (shareLink ? attendee.booking.purchaserFirstName : attendee.firstName) || "there",
        title,
        url,
      }),
      textBody: shareLink
        ? `Share this link with ${guestName} so they can complete their own registration for ${title}. It works for one person, so please don't use it yourself: ${url}`
        : `Complete your own registration for ${title}: ${url}`,
      tag: "retreat-registration",
      templateKey: "retreat-registration",
      metadata: {
        attendeeId: attendee.id,
        bookingId: attendee.bookingId,
        retreatDateId: attendee.booking.retreatDateId,
      },
      dispatchMode: "immediate_best_effort",
    });
  } catch (error) {
    await db.retreatAttendee.update({
      where: { id: attendee.id },
      data: { invitationQueuedAt: null },
    });
    throw error;
  }
  return { skipped: false };
}

export async function inviteRetreatBookingAttendees(bookingId: string) {
  const attendees = await db.retreatAttendee.findMany({
    where: { bookingId, status: { not: "cancelled" } },
    select: { id: true },
  });
  const results = await Promise.allSettled(
    attendees.map((attendee) => sendRetreatRegistrationInvitation(attendee.id, { automatic: true }))
  );
  for (const result of results)
    if (result.status === "rejected")
      console.error("Retreat registration invitation failed", result.reason);
}

export async function getMyRetreatRegistrations(userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  if (!user?.emailVerified) return [];
  const attendees = await db.retreatAttendee.findMany({
    where: {
      status: { not: "cancelled" },
      OR: [{ userId }, { userId: null, email: { equals: user.email, mode: "insensitive" } }],
      booking: {
        bookingStatus: { in: ["deposit_paid", "balance_due", "paid_in_full"] },
        retreatDate: { status: { not: "cancelled" } },
      },
    },
    include: { booking: { include: { retreatDate: true } } },
    orderBy: { booking: { retreatDate: { startsAt: "asc" } } },
  });
  return Promise.all(
    attendees.map(async (attendee) => ({
      id: attendee.id,
      bookingId: attendee.booking.id,
      title: attendee.booking.retreatDate.retreatTitleSnapshot,
      startsAt: attendee.booking.retreatDate.startsAt.toISOString(),
      ...(await getAttendeeReadiness(
        attendee,
        attendee.booking.retreatDate.retreatType === "in_person",
        needsExerciseChecks(attendee.booking.retreatDate)
      )),
    }))
  );
}

export async function getAdminRegistrationRows(retreatDateId: string) {
  const [attendees, deliveries] = await Promise.all([
    db.retreatAttendee.findMany({
      where: { booking: { retreatDateId } },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      include: {
        booking: {
          select: {
            purchaserEmail: true,
            paymentPlanSnapshotJson: true,
            retreatDate: {
              select: {
                retreatType: true,
                eventKind: true,
                educationalFeatures: true,
                requiresOfferingClearance: true,
              },
            },
          },
        },
      },
    }),
    db.emailDelivery.findMany({
      where: {
        templateKey: "retreat-registration",
        metadataJson: { path: ["retreatDateId"], equals: retreatDateId },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        toEmail: true,
        status: true,
        createdAt: true,
        sentAt: true,
        metadataJson: true,
      },
    }),
  ]);
  return Promise.all(
    attendees.map(async (attendee) => {
      const readiness =
        attendee.status === "cancelled"
          ? { complete: false, missing: [] }
          : await getAttendeeReadiness(
              attendee,
              attendee.booking.retreatDate.retreatType === "in_person",
              needsExerciseChecks(attendee.booking.retreatDate)
            );
      return {
        id: attendee.id,
        bookingId: attendee.bookingId,
        name: `${attendee.firstName} ${attendee.lastName}`.trim(),
        email: attendee.email,
        invitationEmail: sharesInvitationLink(attendee)
          ? attendee.booking.purchaserEmail
          : attendee.email,
        isPrimary: attendee.isPrimary,
        healthProfileHref: attendee.userId ? `/admin/members/${attendee.userId}` : null,
        accountLinked: Boolean(attendee.userId),
        status: attendee.status,
        ...readiness,
        phone: attendee.phone || "",
        emergencyContactName: attendee.emergencyContactName || "",
        emergencyContactPhone: attendee.emergencyContactPhone || "",
        dietaryRequirements: attendee.dietaryRequirements || "",
        mobilityNeeds: attendee.mobilityNeeds || "",
        practicalConfirmedAt: attendee.practicalConfirmedAt?.toISOString() || null,
        invitations: deliveries
          .filter((delivery) => {
            const metadata = delivery.metadataJson as Record<string, unknown> | null;
            return metadata?.attendeeId === attendee.id;
          })
          .map((delivery) => ({
            id: delivery.id,
            email: delivery.toEmail,
            status: delivery.status,
            requestedAt: delivery.createdAt.toISOString(),
            sentAt: delivery.sentAt?.toISOString() || null,
          })),
      };
    })
  );
}
