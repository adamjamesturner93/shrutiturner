import { ReplayAssetStatus, ReplayEntitlementAccessType } from "@prisma/client";
import { canViewReplayAsset, canManageRetreatDate } from "@/lib/authz/access";
import { isOwnerAdminRole } from "@/lib/authz/roles";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import type { ReplayPlaybackAccessDto } from "@/lib/api/types";
import { deleteRecording } from "@/lib/daily/service";
import { db } from "@/lib/db";

function now() {
  return new Date();
}

const REPLAY_RESOURCE_TYPE = "retreat_date";

function assertSupportedReplayAsset(resourceType: string) {
  if (resourceType !== REPLAY_RESOURCE_TYPE) {
    throw new Error("REPLAY_NOT_AVAILABLE");
  }
}

export async function syncReplayAssetFromDailyWebhook(input: {
  roomName: string;
  recordingId?: string | null;
  playbackUrl?: string | null;
  status?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  payload?: Record<string, unknown> | null;
}) {
  const matchingRecording = input.recordingId
    ? await db.replayAsset.findUnique({ where: { dailyRecordingId: input.recordingId } })
    : null;
  const asset =
    matchingRecording ||
    (await db.replayAsset.findFirst({
      where: {
        dailyRoomName: input.roomName,
        status: { in: ["processing", "sync_failed"] },
        resourceType: REPLAY_RESOURCE_TYPE,
      },
      orderBy: { createdAt: "desc" },
    }));
  if (!asset) {
    return null;
  }

  const statusToken = (input.status || "").toLowerCase();
  const nextStatus =
    statusToken.includes("fail") || statusToken.includes("error")
      ? ReplayAssetStatus.sync_failed
      : input.playbackUrl || (input.recordingId && /ready|finished|complete/.test(statusToken))
        ? ReplayAssetStatus.ready
        : ReplayAssetStatus.processing;

  const updated = await db.replayAsset.update({
    where: { id: asset.id },
    data: {
      dailyRecordingId: input.recordingId || asset.dailyRecordingId,
      playbackUrl: input.playbackUrl || asset.playbackUrl,
      status: nextStatus,
      startedAt: input.startedAt ? new Date(input.startedAt) : asset.startedAt,
      completedAt: input.completedAt ? new Date(input.completedAt) : asset.completedAt,
      syncError:
        nextStatus === ReplayAssetStatus.sync_failed ? JSON.stringify(input.payload || {}) : null,
    },
  });

  return updated;
}

export async function publishRetreatReplay(
  replayAssetId: string,
  retreatDateId: string,
  actorUserId: string
) {
  const asset = await db.replayAsset.findFirst({
    where: { id: replayAssetId, retreatDateId, resourceType: "retreat_date" },
  });
  if (!asset) throw new Error("REPLAY_NOT_FOUND");
  if (asset.status !== ReplayAssetStatus.ready || !asset.playbackUrl) {
    throw new Error("REPLAY_NOT_READY");
  }
  const retreatDate = await db.retreatDate.findUnique({
    where: { id: retreatDateId },
    select: {
      replayAccessDurationDays: true,
      onlineAccessEntitlements: {
        where: {
          userId: { not: null },
          liveAccessEnabled: true,
          booking: { bookingStatus: { in: ["paid_in_full", "balance_due", "deposit_paid"] } },
          accessType: { in: ["replay_only", "live_and_replay"] },
        },
      },
    },
  });
  if (!retreatDate) return;

  const replayAvailableAt = now();
  const replayExpiresAt = new Date(
    replayAvailableAt.getTime() +
      Math.max(retreatDate.replayAccessDurationDays || 0, 1) * 24 * 60 * 60 * 1000
  );
  const attendeeEntitlements = retreatDate.onlineAccessEntitlements.filter(
    (entitlement): entitlement is typeof entitlement & { userId: string } =>
      Boolean(entitlement.userId)
  );

  await db.$transaction([
    db.retreatDate.update({
      where: { id: retreatDateId },
      data: { replayAvailable: true },
    }),
    db.replayAsset.update({
      where: { id: replayAssetId },
      data: { deleteAfterAt: replayExpiresAt },
    }),
    ...attendeeEntitlements.map((entitlement) =>
      db.retreatOnlineAccessEntitlement.update({
        where: { id: entitlement.id },
        data: {
          replayAccessEnabled: true,
          replayAvailableAt,
          replayExpiresAt,
        },
      })
    ),
    ...attendeeEntitlements.map((entitlement) =>
      db.replayEntitlement.upsert({
        where: {
          replayAssetId_userId_accessType: {
            replayAssetId,
            userId: entitlement.userId,
            accessType: ReplayEntitlementAccessType.participant,
          },
        },
        create: {
          replayAssetId,
          userId: entitlement.userId,
          accessType: ReplayEntitlementAccessType.participant,
          startsAt: replayAvailableAt,
          endsAt: replayExpiresAt,
        },
        update: {
          startsAt: replayAvailableAt,
          endsAt: replayExpiresAt,
          revokedAt: null,
          revokedByUserId: null,
        },
      })
    ),
  ]);
  await createAdminActionLog({
    actorUserId,
    actionType: "retreat_replay_published",
    targetType: "replay_asset",
    targetId: replayAssetId,
    metadataJson: { retreatDateId, replayExpiresAt: replayExpiresAt.toISOString() },
  });
  return { replayAssetId, replayAvailableAt, replayExpiresAt };
}

export async function revokeRetreatReplay(
  replayAssetId: string,
  retreatDateId: string,
  actorUserId: string
) {
  const asset = await db.replayAsset.findFirst({
    where: { id: replayAssetId, retreatDateId, resourceType: "retreat_date" },
    select: { id: true },
  });
  if (!asset) throw new Error("REPLAY_NOT_FOUND");
  const revokedAt = now();
  await db.$transaction([
    db.retreatDate.update({
      where: { id: retreatDateId },
      data: { replayAvailable: false },
    }),
    db.retreatOnlineAccessEntitlement.updateMany({
      where: { retreatDateId },
      data: { replayAccessEnabled: false, replayAvailableAt: null, replayExpiresAt: null },
    }),
    db.replayEntitlement.updateMany({
      where: { replayAssetId, revokedAt: null },
      data: { revokedAt, revokedByUserId: actorUserId },
    }),
  ]);
  await createAdminActionLog({
    actorUserId,
    actionType: "retreat_replay_revoked",
    targetType: "replay_asset",
    targetId: replayAssetId,
    metadataJson: { retreatDateId },
  });
  return { replayAssetId, revokedAt };
}

export async function getReplayPlaybackAccess(
  replayAssetId: string,
  userId: string
): Promise<ReplayPlaybackAccessDto> {
  const [asset, user] = await Promise.all([
    db.replayAsset.findUniqueOrThrow({
      where: { id: replayAssetId },
      include: {
        entitlements: {
          where: {
            userId,
            revokedAt: null,
          },
          orderBy: { endsAt: "desc" },
          take: 1,
        },
      },
    }),
    db.user.findUnique({
      where: { id: userId },
      select: { role: true },
    }),
  ]);

  const accessAllowed = await canViewReplayAsset(userId, replayAssetId);
  if (!accessAllowed) {
    throw new Error("FORBIDDEN");
  }

  if (asset.retreatDateId && !(await canManageRetreatDate(userId, asset.retreatDateId))) {
    if (
      asset.entitlements[0]?.accessType === "participant" &&
      !(await db.retreatOnlineAccessEntitlement.findFirst({
        where: {
          retreatDateId: asset.retreatDateId,
          userId,
          replayAccessEnabled: true,
          booking: {
            bookingStatus: { in: ["paid_in_full", "balance_due", "deposit_paid"] },
            retreatDate: { status: { not: "cancelled" } },
          },
        },
        select: { id: true },
      }))
    )
      throw new Error("FORBIDDEN");
    const { assertEventExerciseClearance } = await import("@/lib/retreats/offering-clearance");
    await assertEventExerciseClearance(userId, asset.retreatDateId);
  }
  assertSupportedReplayAsset(asset.resourceType);

  if (!user) {
    throw new Error("FORBIDDEN");
  }

  const isOwnerAdmin = isOwnerAdminRole(user.role);

  if (!isOwnerAdmin) {
    const entitlement = asset.entitlements[0] || null;
    if (!entitlement) {
      throw new Error("FORBIDDEN");
    }
    if (entitlement.endsAt <= now()) {
      throw new Error("REPLAY_EXPIRED");
    }
  }

  if (asset.status !== ReplayAssetStatus.ready || !asset.playbackUrl) {
    throw new Error("REPLAY_NOT_READY");
  }

  if (isOwnerAdmin) {
    await createAdminActionLog({
      actorUserId: userId,
      actionType: "replay_playback_opened",
      targetType: "replay_asset",
      targetId: asset.id,
      metadataJson: {
        status: asset.status,
      },
    });
  }

  return {
    replayAssetId: asset.id,
    playbackUrl: asset.playbackUrl,
    status: asset.status,
  };
}

export async function revokeReplayEntitlement(input: {
  replayAssetId: string;
  userId: string;
  actorUserId: string;
  accessType?: ReplayEntitlementAccessType;
  reason?: string | null;
}) {
  const asset = await db.replayAsset.findUniqueOrThrow({
    where: { id: input.replayAssetId },
    select: { resourceType: true },
  });
  assertSupportedReplayAsset(asset.resourceType);

  const entitlement = await db.replayEntitlement.findFirst({
    where: {
      replayAssetId: input.replayAssetId,
      userId: input.userId,
      accessType: input.accessType,
      revokedAt: null,
    },
    orderBy: { createdAt: "desc" },
  });
  if (!entitlement) {
    throw new Error("REPLAY_ENTITLEMENT_NOT_FOUND");
  }

  const updated = await db.replayEntitlement.update({
    where: { id: entitlement.id },
    data: {
      revokedAt: now(),
      revokedByUserId: input.actorUserId,
    },
  });

  await createAdminActionLog({
    actorUserId: input.actorUserId,
    actionType: "replay_entitlement_revoked",
    targetType: "replay_entitlement",
    targetId: updated.id,
    reason: input.reason || null,
    oldValueJson: {
      revokedAt: null,
    },
    newValueJson: {
      revokedAt: updated.revokedAt?.toISOString() || null,
    },
  });

  return updated;
}

export async function deleteReplayAssetNow(replayAssetId: string, actorUserId: string) {
  const asset = await db.replayAsset.findUniqueOrThrow({
    where: { id: replayAssetId },
  });
  assertSupportedReplayAsset(asset.resourceType);

  let nextStatus: ReplayAssetStatus = ReplayAssetStatus.deleted;
  let deletedAt = now();
  let syncError: string | null = null;

  try {
    if (asset.dailyRecordingId) {
      await deleteRecording(asset.dailyRecordingId);
    }
  } catch (error) {
    nextStatus = ReplayAssetStatus.delete_failed;
    deletedAt = asset.deletedAt || now();
    syncError = error instanceof Error ? error.message : "Delete failed";
  }

  const updated = await db.replayAsset.update({
    where: { id: replayAssetId },
    data: {
      status: nextStatus,
      deletedAt,
      syncError,
    },
  });

  await createAdminActionLog({
    actorUserId,
    actionType: "replay_deleted",
    targetType: "replay_asset",
    targetId: replayAssetId,
    metadataJson: {
      status: updated.status,
      dailyRecordingId: updated.dailyRecordingId,
    },
  });

  return updated;
}

export async function cleanupExpiredReplayAssets() {
  // No resource type filter: recordings of retired classes and programmes must still be deleted.
  const assets = await db.replayAsset.findMany({
    where: {
      deleteAfterAt: {
        lte: now(),
      },
      // Educational workshops warn Shruti first. See workshop-recording.ts.
      NOT: { retreatDate: { educationalFeatures: true } },
      status: {
        in: [
          ReplayAssetStatus.ready,
          ReplayAssetStatus.processing,
          ReplayAssetStatus.sync_failed,
          ReplayAssetStatus.delete_failed,
        ],
      },
    },
    orderBy: { deleteAfterAt: "asc" },
  });

  let deleted = 0;
  let failed = 0;

  for (const asset of assets) {
    await db.replayAsset.update({
      where: { id: asset.id },
      data: {
        status: ReplayAssetStatus.delete_pending,
      },
    });

    try {
      if (asset.dailyRecordingId) {
        await deleteRecording(asset.dailyRecordingId);
      }

      await db.replayAsset.update({
        where: { id: asset.id },
        data: {
          status: ReplayAssetStatus.deleted,
          deletedAt: now(),
          syncError: null,
        },
      });
      deleted += 1;
    } catch (error) {
      await db.replayAsset.update({
        where: { id: asset.id },
        data: {
          status: ReplayAssetStatus.delete_failed,
          syncError: error instanceof Error ? error.message : "Delete failed",
        },
      });
      failed += 1;
    }
  }

  return {
    processed: assets.length,
    deleted,
    failed,
  };
}
