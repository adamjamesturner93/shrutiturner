import { createHash } from "node:crypto";
import { PrivacyRequestStatus, PrivacyRequestType, Prisma } from "@prisma/client";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { db } from "@/lib/db";
import { forgetAccount } from "@/lib/privacy/account-status";
import { addMonths, getActivity } from "@/lib/privacy/activity";
import { anonymisedEmail, areDeletionRulesOn, eraseAccount } from "@/lib/privacy/erase";
import { findAccountHold } from "@/lib/privacy/holds";
import { CLEARANCE_RECORD_KEPT, RETENTION } from "@/lib/privacy/periods";
import { createZipArchive } from "@/lib/privacy/zip";
import { recordUserLifecycleEvent } from "@/lib/user-lifecycle";

function buildChecksum(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function toJsonString(value: unknown) {
  return JSON.stringify(value, null, 2);
}

function countRows(value: unknown) {
  if (Array.isArray(value)) return value.length;
  return value ? 1 : 0;
}

export async function buildUserExportData(userId: string) {
  const [
    user,
    newsletter,
    comments,
    reactions,
    healthProfile,
    healthRevisions,
    acceptances,
    retreatBookings,
    billingEvents,
    privacyRequests,
    coachingApplications,
    contactSubmissions,
    giftPurchases,
    workshopQuestions,
    exerciseClearance,
    participation,
    liveAttendance,
    liveChatMessages,
    optionalChoices,
  ] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
    }),
    db.newsletterSubscriber.findUnique({
      where: { userId },
    }),
    db.blogComment.findMany({
      where: { authorUserId: userId },
      orderBy: { createdAt: "desc" },
    }),
    db.blogReaction.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    }),
    db.healthProfile.findUnique({
      where: { userId },
      include: {
        selections: true,
      },
    }),
    db.healthProfileRevision.findMany({
      where: {
        profile: {
          userId,
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.acceptanceEvent.findMany({
      where: { userId },
      orderBy: { acceptedAt: "desc" },
    }),
    db.retreatBooking.findMany({
      where: {
        OR: [{ purchaserUserId: userId }, { attendeeUserId: userId }],
      },
      orderBy: { bookedAt: "desc" },
    }),
    db.billingEvent.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    }),
    db.privacyRequest.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    }),
    db.coachingApplication.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    }),
    db.contactSubmission.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    }),
    db.giftPurchase.findMany({
      where: {
        OR: [{ purchaserUserId: userId }, { redeemedByUserId: userId }],
      },
      orderBy: { createdAt: "desc" },
    }),
    db.workshopQuestion.findMany({
      where: { askerUserId: userId },
      orderBy: { createdAt: "desc" },
    }),
    db.offeringClearance.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      omit: { reviewerId: true },
    }),
    // Their own record, and any that Shruti confirmed is also them. Never one that only might be.
    db.participationPerson.findMany({
      where: { OR: [{ userId }, { joinedTo: { userId } }, { joined: { some: { userId } } }] },
      select: {
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        dob: true,
        records: {
          select: { type: true, occurredAt: true, endsAt: true, dataJson: true },
          orderBy: { occurredAt: "desc" },
        },
      },
    }),
    db.retreatLiveAttendance.findMany({
      where: { userId },
      orderBy: { joinedAt: "desc" },
      select: { joinedAt: true, leftAt: true, durationSeconds: true, retreatDateId: true },
    }),
    db.retreatLiveChatMessage.findMany({
      where: { senderUserId: userId, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { text: true, type: true, createdAt: true, retreatDateId: true },
    }),
    db.consentChoice.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { purpose: true, scope: true, agreed: true, statement: true, createdAt: true },
    }),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    account: user,
    billingEvents,
    newsletter,
    blogComments: comments,
    blogReactions: reactions,
    healthProfile,
    healthRevisions,
    consentHistory: acceptances,
    retreatBookings,
    privacyRequests,
    coachingApplications,
    contactSubmissions,
    giftPurchases,
    workshopQuestions,
    exerciseClearance,
    participation,
    liveAttendance,
    liveChatMessages,
    optionalChoices,
  };
}

type PrivacyExportData = Awaited<ReturnType<typeof buildUserExportData>>;

/** Exports made before classes and programmes were retired also hold these sections. */
const RETIRED_EXPORT_SECTIONS = [
  { key: "memberships", dataKey: "memberships" },
  { key: "class-bookings", dataKey: "classBookings" },
  { key: "attendance", dataKey: "attendance" },
  { key: "small-group-enrolments", dataKey: "smallGroupEnrollments" },
];

function getRetiredExportSections(exportData: PrivacyExportData) {
  const stored = exportData as Record<string, unknown>;
  return RETIRED_EXPORT_SECTIONS.filter(({ dataKey }) => dataKey in stored).map(
    ({ key, dataKey }) => ({ key, fileName: `${key}.json`, data: stored[dataKey] })
  );
}

type PrivacyExportManifest = {
  requestId: string;
  userId: string;
  actorUserId: string;
  generatedAt: string;
  checksum: string;
  includedSections: string[];
  rowCounts: Record<string, number>;
};

function getPrivacyExportSections(exportData: PrivacyExportData): Array<{
  key: string;
  fileName: string;
  data: unknown;
}> {
  return [
    ...getRetiredExportSections(exportData),
    { key: "account", fileName: "account.json", data: exportData.account },
    { key: "newsletter", fileName: "newsletter.json", data: exportData.newsletter },
    { key: "billing-events", fileName: "billing-events.json", data: exportData.billingEvents },
    { key: "health-profile", fileName: "health-profile.json", data: exportData.healthProfile },
    {
      key: "health-revisions",
      fileName: "health-revisions.json",
      data: exportData.healthRevisions,
    },
    { key: "consent-history", fileName: "consent-history.json", data: exportData.consentHistory },
    {
      key: "retreat-bookings",
      fileName: "retreat-bookings.json",
      data: exportData.retreatBookings,
    },
    { key: "blog-comments", fileName: "blog-comments.json", data: exportData.blogComments },
    { key: "blog-reactions", fileName: "blog-reactions.json", data: exportData.blogReactions },
    {
      key: "privacy-requests",
      fileName: "privacy-requests.json",
      data: exportData.privacyRequests,
    },
    {
      key: "coaching-applications",
      fileName: "coaching-applications.json",
      data: exportData.coachingApplications,
    },
    {
      key: "contact-submissions",
      fileName: "contact-submissions.json",
      data: exportData.contactSubmissions,
    },
    { key: "gift-purchases", fileName: "gift-purchases.json", data: exportData.giftPurchases },
    // Only for people who have any. Older stored exports don't have these at all.
    ...[
      { key: "workshop-questions", data: exportData.workshopQuestions },
      { key: "exercise-clearance", data: exportData.exerciseClearance },
      { key: "exercise-record", data: exportData.participation },
      { key: "live-event-attendance", data: exportData.liveAttendance },
      { key: "live-event-chat", data: exportData.liveChatMessages },
      { key: "optional-choices", data: exportData.optionalChoices },
    ]
      .filter(({ data }) => data?.length)
      .map((section) => ({ ...section, fileName: `${section.key}.json` })),
  ];
}

function buildPrivacyExportMetadata(exportData: PrivacyExportData) {
  const sections = getPrivacyExportSections(exportData);
  const includedSections = sections.map((section) => section.key);
  const rowCounts = Object.fromEntries(
    sections.map((section) => [section.key, countRows(section.data)])
  );

  return {
    includedSections,
    rowCounts,
  };
}

function buildPrivacyExportReadme(manifest: PrivacyExportManifest) {
  return [
    "Shruti Turner privacy export",
    "",
    `Request ID: ${manifest.requestId}`,
    `Subject user ID: ${manifest.userId}`,
    `Generated at: ${manifest.generatedAt}`,
    `Checksum: ${manifest.checksum}`,
    "",
    "Files included:",
    ...manifest.includedSections.map(
      (section) => `- ${section} (${manifest.rowCounts[section] || 0} record(s))`
    ),
    "",
    "This package is generated for privacy-access handling and contains the server-side records",
    "currently associated with the subject account in the live platform.",
  ].join("\n");
}

function buildPrivacyExportArchive(input: {
  requestId: string;
  userId: string;
  actorUserId: string;
  generatedAt: Date;
  checksum: string;
  exportData: PrivacyExportData;
  includedSections: string[];
  rowCounts: Record<string, number>;
}) {
  const manifest: PrivacyExportManifest = {
    requestId: input.requestId,
    userId: input.userId,
    actorUserId: input.actorUserId,
    generatedAt: input.generatedAt.toISOString(),
    checksum: input.checksum,
    includedSections: input.includedSections,
    rowCounts: input.rowCounts,
  };

  const entries = [
    {
      name: "README.txt",
      data: buildPrivacyExportReadme(manifest),
      modifiedAt: input.generatedAt,
    },
    {
      name: "manifest.json",
      data: toJsonString(manifest),
      modifiedAt: input.generatedAt,
    },
    {
      name: "summary.json",
      data: toJsonString({
        exportedAt: input.exportData.exportedAt,
        includedSections: input.includedSections,
        rowCounts: input.rowCounts,
      }),
      modifiedAt: input.generatedAt,
    },
    ...getPrivacyExportSections(input.exportData).map((section) => ({
      name: section.fileName,
      data: toJsonString(section.data),
      modifiedAt: input.generatedAt,
    })),
  ];

  return createZipArchive(entries);
}

function toExportDownloadFileName(userId: string, requestId: string) {
  return `privacy-export-${userId}-${requestId}.zip`;
}

export async function createPrivacyExportRequest(actorUserId: string, userId: string) {
  const exportData = await buildUserExportData(userId);
  const serialized = JSON.stringify(exportData);
  const checksum = buildChecksum(serialized);
  const generatedAt = new Date();
  const metadata = buildPrivacyExportMetadata(exportData);

  const request = await db.privacyRequest.create({
    data: {
      userId,
      actorUserId,
      type: PrivacyRequestType.export,
      status: PrivacyRequestStatus.completed,
      generatedAt,
      summaryChecksum: checksum,
      summaryJson: exportData as Prisma.InputJsonValue,
      exportSectionsJson: metadata.includedSections as Prisma.InputJsonValue,
      exportRowCountsJson: metadata.rowCounts as Prisma.InputJsonValue,
    },
  });

  await createAdminActionLog({
    actorUserId,
    actionType: "privacy_export_generated",
    targetType: "privacy_request",
    targetId: request.id,
    metadataJson: {
      userId,
      checksum,
      sections: metadata.includedSections,
      rowCounts: metadata.rowCounts,
    },
  });

  return {
    request,
    checksum,
    includedSections: metadata.includedSections,
    rowCounts: metadata.rowCounts,
    fileName: toExportDownloadFileName(userId, request.id),
  };
}

export async function downloadPrivacyExportRequest(requestId: string) {
  const request = await db.privacyRequest.findUnique({
    where: { id: requestId },
  });

  if (!request || request.type !== PrivacyRequestType.export) {
    throw new Error("NOT_FOUND");
  }

  if (
    request.status !== PrivacyRequestStatus.completed ||
    !request.generatedAt ||
    !request.summaryChecksum ||
    !request.summaryJson
  ) {
    throw new Error("EXPORT_NOT_READY");
  }

  const exportData = request.summaryJson as unknown as PrivacyExportData;
  const metadata = buildPrivacyExportMetadata(exportData);
  const archive = buildPrivacyExportArchive({
    requestId: request.id,
    userId: request.userId,
    actorUserId: request.actorUserId,
    generatedAt: request.generatedAt,
    checksum: request.summaryChecksum,
    exportData,
    includedSections:
      (Array.isArray(request.exportSectionsJson)
        ? request.exportSectionsJson.map((section) => String(section))
        : metadata.includedSections) || metadata.includedSections,
    rowCounts: (request.exportRowCountsJson as Record<string, number> | null) || metadata.rowCounts,
  });

  return {
    request,
    fileName: toExportDownloadFileName(request.userId, request.id),
    contentType: "application/zip",
    archive,
  };
}

/** For the person themselves, before they delete their account. */
export function describeWhatIsKept() {
  return areDeletionRulesOn()
    ? `${CLEARANCE_RECORD_KEPT} We also keep payment records for as long as tax law requires.`
    : `We keep your health declarations and the terms you accepted for up to ${RETENTION.deletedAccountMonths} months, and payment records for as long as the law requires.`;
}

export async function previewPrivacyDeletion(userId: string) {
  const [openDisputes, sessions, healthProfile, retreatBookings, hold, activity] =
    await Promise.all([
      db.billingDisputeCase.count({
        where: {
          userId,
          status: "open",
        },
      }),
      db.session.count({ where: { userId } }),
      db.healthProfile.findUnique({
        where: { userId },
        select: { id: true },
      }),
      db.retreatBooking.count({
        where: {
          OR: [{ purchaserUserId: userId }, { attendeeUserId: userId }],
        },
      }),
      findAccountHold(userId),
      getActivity(userId),
    ]);

  const activeLegalHold = hold ? "Active legal hold" : null;

  return {
    userId,
    blocked: openDisputes > 0 || Boolean(activeLegalHold),
    /** False when they mustn't be told about a hold. */
    tellPerson: hold?.tellPerson ?? true,
    blockReason: activeLegalHold || (openDisputes > 0 ? "Active dispute hold" : null),
    /** What they still have. They can't delete the account themselves until it's finished. */
    current: activity.current,
    hasLiveSubscription: activity.hasLiveSubscription,
    summary: {
      authSessions: sessions,
      hasHealthProfile: Boolean(healthProfile),
      retreatBookings,
    },
    deletes: [
      "Every way to log in, including Google",
      "Profile, photo and preferences",
      "Questions, chat messages and attendance from live events",
      "Content of emails sent to them or about them",
      ...(areDeletionRulesOn()
        ? ["Health declarations, exercise clearance and the terms they accepted"]
        : []),
    ],
    anonymises: [
      "Their own details on bookings and gifts",
      "Coaching enquiries and contact messages",
      "Newsletter subscription, which ends",
      "Blog comments, which stay without a name",
    ],
    preserves: [
      ...(areDeletionRulesOn()
        ? [
            `If they took part in exercise, the private record for ${RETENTION.participationYears} years after each activity ended`,
            `Payment records for ${RETENTION.paymentYears} years`,
          ]
        : [
            "Health declarations and accepted terms for up to 6 months after deletion",
            "Payment records",
          ]),
      "Dispute and audit records",
      "Requests they made about their information",
    ],
  };
}

/**
 * Deletes an account because someone asked. People can't delete their own while they still have
 * something booked, paid for or open. Shruti can, if they insist.
 */
export async function executePrivacyDeletion(actorUserId: string, userId: string) {
  const preview = await previewPrivacyDeletion(userId);
  if (!preview.blocked && actorUserId === userId && preview.current.length)
    throw new Error("PRIVACY_DELETION_CURRENT", { cause: preview.current });
  // This is included if they download their information.
  const blockReason =
    preview.blocked && !preview.tellPerson ? "Needs Shruti's help" : preview.blockReason;
  const request = await db.privacyRequest.create({
    data: {
      userId,
      actorUserId,
      type: PrivacyRequestType.deletion,
      status: preview.blocked ? PrivacyRequestStatus.blocked : PrivacyRequestStatus.pending,
      blockReason,
      summaryJson: preview.summary as Prisma.InputJsonValue,
    },
  });

  if (preview.blocked) {
    await createAdminActionLog({
      actorUserId,
      actionType: "privacy_deletion_blocked",
      targetType: "privacy_request",
      targetId: request.id,
      reason: preview.blockReason,
      metadataJson: { userId },
    });
    throw new Error("PRIVACY_DELETION_BLOCKED", { cause: blockReason });
  }

  const executedAt = new Date();
  await eraseAccount(userId, {
    reason: "request",
    now: executedAt,
    alsoDo: (tx) =>
      tx.privacyRequest.update({
        where: { id: request.id },
        data: { status: PrivacyRequestStatus.completed, executedAt },
      }),
  });
  forgetAccount(userId);

  await createAdminActionLog({
    actorUserId,
    actionType: "privacy_deletion_executed",
    targetType: "privacy_request",
    targetId: request.id,
    metadataJson: {
      userId,
      replacementEmail: anonymisedEmail(userId),
      ...(areDeletionRulesOn()
        ? {}
        : {
            retainedUntil: addMonths(executedAt, RETENTION.deletedAccountMonths).toISOString(),
            retainedData: ["acceptance_events", "health_profile"],
          }),
    },
  });

  await recordUserLifecycleEvent({
    eventType: "user_deleted",
    userId,
    actorUserId,
    payload: { replacementEmail: anonymisedEmail(userId) },
  }).catch(() => null);

  return db.privacyRequest.findUniqueOrThrow({
    where: { id: request.id },
  });
}
