import "server-only";
import {
  WorkshopReplayChatMode,
  type MediaFile,
  type Prisma,
  type ReplayAsset,
} from "@prisma/client";
import { z } from "zod";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { getRecordingLink } from "@/lib/daily/service";
import { db } from "@/lib/db";
import { displayName } from "@/lib/retreats/live-service";
import { formatVideoTime } from "@/lib/retreats/replay-format";
import { assertEventExerciseClearance } from "@/lib/retreats/offering-clearance";
import {
  finishUpload,
  getWorkshopMembership,
  hasEnded,
  listReleasedFiles,
  requireEducationalEvent,
} from "@/lib/retreats/workshop-files";
import {
  deleteWorkshopVideo,
  keepUntil,
  syncWorkshopRecordings,
} from "@/lib/retreats/workshop-recording";
import { getFileLink, isStorageConfigured } from "@/lib/storage";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Long enough to watch with pauses. The player asks for a new link when one runs out. */
const PLAYBACK_LINK_SECONDS = 4 * 60 * 60;
const GONE = ["delete_pending", "deleted", "delete_failed"];
const ACTIVE_BOOKINGS = ["deposit_paid", "balance_due", "paid_in_full"] as const;

const nameSelect = {
  select: { firstName: true, lastName: true, name: true, email: true },
} as const;

type AssetRow = ReplayAsset & { mediaFile: MediaFile | null };

async function getVideoLink(asset: AssetRow) {
  if (asset.status !== "ready") throw new Error("REPLAY_NOT_READY");
  if (asset.mediaFile) return getFileLink(asset.mediaFile, PLAYBACK_LINK_SECONDS);
  if (!asset.dailyRecordingId) throw new Error("REPLAY_NOT_READY");
  return getRecordingLink(asset.dailyRecordingId, PLAYBACK_LINK_SECONDS);
}

type AccessRules = {
  replayPublishedAt: Date | null;
  replayAccessDurationDays: number | null;
};

/** Everyone's viewing period starts when the replay is first published, unless one person has longer. */
export function getReplayAccessEnd(event: AccessRules, extendedUntil: Date | null) {
  if (!event.replayPublishedAt) return null;
  const standard = new Date(
    event.replayPublishedAt.getTime() + (event.replayAccessDurationDays || 0) * DAY_MS
  );
  return extendedUntil && extendedUntil > standard ? extendedUntil : standard;
}

/** The moment chat times are measured from: when the video starts. */
async function getChatStart(
  event: { id: string; liveStartedAt: Date | null; startsAt: Date },
  asset: Pick<ReplayAsset, "startedAt"> | null,
  tx: Prisma.TransactionClient = db
) {
  if (asset?.startedAt) return asset.startedAt;
  const first = await tx.replayAsset.findFirst({
    where: { retreatDateId: event.id, startedAt: { not: null } },
    orderBy: { startedAt: "asc" },
  });
  return first?.startedAt || event.liveStartedAt || event.startsAt;
}

const secondsInto = (sentAt: Date, start: Date, offset: number) =>
  Math.max(0, Math.round((sentAt.getTime() - start.getTime()) / 1000) + offset);

/** Everything Shruti needs to check a replay before sharing it. */
export async function getReplayReview(retreatDateId: string) {
  const event = await requireEducationalEvent(retreatDateId);
  let checkFailed = false;
  if (event.isRecorded && event.dailyRoomName && event.liveRecordingState !== "idle") {
    const unsettled = await db.replayAsset.count({
      where: { retreatDateId, status: "processing" },
    });
    const any = await db.replayAsset.count({ where: { retreatDateId } });
    if (unsettled || !any)
      await syncWorkshopRecordings(event).catch((error) => {
        checkFailed = true;
        console.error("Could not check Daily for recordings", error);
      });
  }
  const [assets, messages, liveMessages, people] = await Promise.all([
    db.replayAsset.findMany({
      where: { retreatDateId, status: { notIn: ["deleted"] } },
      include: { mediaFile: true },
      orderBy: [{ startedAt: "asc" }, { createdAt: "asc" }],
    }),
    db.workshopReplayMessage.findMany({
      where: { retreatDateId },
      include: { sender: nameSelect },
      orderBy: [{ sentAt: "asc" }, { id: "asc" }],
    }),
    db.retreatLiveChatMessage.count({
      where: { retreatDateId, deletedAt: null, expiresAt: { gt: new Date() } },
    }),
    db.retreatOnlineAccessEntitlement.findMany({
      where: {
        retreatDateId,
        liveAccessEnabled: true,
        booking: { bookingStatus: { in: [...ACTIVE_BOOKINGS] } },
      },
      include: { user: nameSelect },
      orderBy: { attendeeEmail: "asc" },
    }),
  ]);
  const published = assets.find((asset) => asset.id === event.publishedReplayAssetId) || null;
  const chatStart = await getChatStart(event, published || assets[0] || null);
  return {
    isRecorded: event.isRecorded,
    ended: hasEnded(event),
    recordingState: event.liveRecordingState,
    storageReady: isStorageConfigured(),
    checkFailed,
    timezone: event.timezone,
    accessDays: event.replayAccessDurationDays || 0,
    publishedAt: event.replayPublishedAt?.toISOString() || null,
    publishedVideoId: published?.id || null,
    accessEndsAt: getReplayAccessEnd(event, null)?.toISOString() || null,
    /** Personal extensions can't go past this. */
    deletesAt: published?.deleteAfterAt?.toISOString() || null,
    videos: assets.map((asset) => ({
      id: asset.id,
      uploadedName: asset.mediaFile?.fileName || null,
      status: GONE.includes(asset.status)
        ? ("deleting" as const)
        : asset.status === "ready"
          ? ("ready" as const)
          : asset.status === "sync_failed"
            ? ("failed" as const)
            : ("processing" as const),
      startedAt: asset.startedAt?.toISOString() || null,
      createdAt: asset.createdAt.toISOString(),
      durationSeconds:
        asset.startedAt && asset.completedAt
          ? Math.round((asset.completedAt.getTime() - asset.startedAt.getTime()) / 1000)
          : null,
      deletesAt: asset.deleteAfterAt?.toISOString() || null,
    })),
    chat: {
      mode: event.replayChatMode,
      offsetSeconds: event.replayChatOffsetSeconds,
      available: messages.length || liveMessages,
      messages: messages.map((message) => ({
        id: message.id,
        sender: displayName(message.sender),
        isHost: message.isHost,
        text: message.text,
        hidden: message.hidden,
        seconds: secondsInto(message.sentAt, chatStart, event.replayChatOffsetSeconds),
      })),
    },
    people: people.map((person) => ({
      id: person.id,
      name: person.user ? displayName(person.user) : person.attendeeEmail,
      email: person.attendeeEmail,
      extendedUntil: person.replayExtendedUntil?.toISOString() || null,
    })),
  };
}
export type ReplayReviewDto = Awaited<ReturnType<typeof getReplayReview>>;

/** Keeps a copy of the public chat, because the live copy is deleted after 30 days. */
async function keepChat(tx: Prisma.TransactionClient, retreatDateId: string) {
  const messages = await tx.retreatLiveChatMessage.findMany({
    where: { retreatDateId, deletedAt: null },
    include: {
      sender: {
        select: {
          role: true,
          retreatInstructorAssignments: { where: { retreatDateId }, select: { id: true } },
        },
      },
    },
  });
  await tx.workshopReplayMessage.createMany({
    data: messages.map((message) => ({
      retreatDateId,
      chatMessageId: message.id,
      senderUserId: message.senderUserId,
      isHost:
        ["admin", "owner_admin"].includes(message.sender.role) ||
        message.sender.retreatInstructorAssignments.length > 0,
      text: message.text,
      sentAt: message.createdAt,
    })),
    skipDuplicates: true,
  });
}

const changeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("publish"), videoId: z.string().min(1) }),
  z.object({ action: z.literal("unpublish") }),
  z.object({ action: z.literal("add_upload"), fileId: z.string().min(1) }),
  z.object({ action: z.literal("delete_video"), videoId: z.string().min(1) }),
  z.object({
    action: z.literal("chat"),
    mode: z.nativeEnum(WorkshopReplayChatMode),
    offsetSeconds: z.number().int().min(-14400).max(14400),
  }),
  z.object({ action: z.literal("message"), messageId: z.string().min(1), hidden: z.boolean() }),
  z.object({
    action: z.literal("extend"),
    personId: z.string().min(1),
    until: z.iso.datetime().nullable(),
  }),
]);

export async function changeReplay(input: {
  retreatDateId: string;
  actorUserId: string;
  change: unknown;
}) {
  const { retreatDateId } = input;
  const change = changeSchema.parse(input.change);
  const event = await requireEducationalEvent(retreatDateId);
  if (!event.isRecorded) throw new Error("REPLAY_NOT_PROMISED");
  const log = (actionType: string, metadataJson: Prisma.InputJsonObject = {}) =>
    createAdminActionLog({
      actorUserId: input.actorUserId,
      actionType,
      targetType: "retreat_date",
      targetId: retreatDateId,
      metadataJson,
    });

  switch (change.action) {
    case "publish": {
      if (event.status === "cancelled" || !hasEnded(event))
        throw new Error("WORKSHOP_NOT_FINISHED");
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "RetreatDate" WHERE "id" = ${retreatDateId} FOR UPDATE`;
        const current = await tx.retreatDate.findUniqueOrThrow({ where: { id: retreatDateId } });
        const asset = await tx.replayAsset.findFirst({
          where: { id: change.videoId, retreatDateId },
        });
        if (!asset) throw new Error("NOT_FOUND");
        if (asset.status !== "ready") throw new Error("REPLAY_NOT_READY");
        if (current.replayChatMode !== "hidden") await keepChat(tx, retreatDateId);
        // Swapping the video keeps the first date, so nobody's viewing period changes.
        const publishedAt = current.replayPublishedAt || new Date();
        await tx.retreatDate.update({
          where: { id: retreatDateId },
          data: { replayPublishedAt: publishedAt, publishedReplayAssetId: asset.id },
        });
        await tx.replayAsset.update({
          where: { id: asset.id },
          data: { deleteAfterAt: keepUntil(publishedAt), deletionWarnedAt: null },
        });
      });
      await log("workshop_replay_published", { videoId: change.videoId });
      break;
    }
    case "unpublish":
      await db.retreatDate.update({
        where: { id: retreatDateId },
        data: { replayPublishedAt: null, publishedReplayAssetId: null },
      });
      await log("workshop_replay_unpublished");
      break;
    case "add_upload": {
      const file = await finishUpload(retreatDateId, change.fileId);
      if (!file.contentType.startsWith("video/")) throw new Error("VIDEO_TYPE");
      await db.replayAsset.create({
        data: {
          resourceType: "retreat_date",
          retreatDateId,
          mediaFileId: file.id,
          status: "ready",
          deleteAfterAt: keepUntil(new Date()),
        },
      });
      break;
    }
    case "delete_video": {
      const asset = await db.replayAsset.findFirst({
        where: { id: change.videoId, retreatDateId, status: { not: "deleted" } },
      });
      if (!asset) throw new Error("NOT_FOUND");
      if (asset.id === event.publishedReplayAssetId) throw new Error("REPLAY_PUBLISHED");
      if (asset.status === "processing") throw new Error("REPLAY_NOT_READY");
      await deleteWorkshopVideo(asset.id);
      await log("workshop_video_deleted", { videoId: asset.id });
      break;
    }
    case "chat":
      await db.$transaction(async (tx) => {
        if (change.mode !== "hidden") await keepChat(tx, retreatDateId);
        await tx.retreatDate.update({
          where: { id: retreatDateId },
          data: { replayChatMode: change.mode, replayChatOffsetSeconds: change.offsetSeconds },
        });
      });
      break;
    case "message": {
      const { count } = await db.workshopReplayMessage.updateMany({
        where: { id: change.messageId, retreatDateId },
        data: { hidden: change.hidden },
      });
      if (!count) throw new Error("NOT_FOUND");
      break;
    }
    case "extend": {
      const until = change.until ? new Date(change.until) : null;
      if (until) {
        const standard = getReplayAccessEnd(event, null);
        const asset = event.publishedReplayAssetId
          ? await db.replayAsset.findUnique({ where: { id: event.publishedReplayAssetId } })
          : null;
        if (!standard || !asset) throw new Error("REPLAY_NOT_PUBLISHED");
        if (until <= standard || until <= new Date()) throw new Error("EXTENSION_TOO_SHORT");
        if (asset.deleteAfterAt && until > asset.deleteAfterAt)
          throw new Error("EXTENSION_TOO_LONG");
      }
      const { count } = await db.retreatOnlineAccessEntitlement.updateMany({
        where: { id: change.personId, retreatDateId },
        data: { replayExtendedUntil: until },
      });
      if (!count) throw new Error("NOT_FOUND");
      await log("workshop_replay_extended", {
        personId: change.personId,
        until: change.until,
      });
      break;
    }
  }
  return getReplayReview(retreatDateId);
}

export async function getReviewVideoLink(retreatDateId: string, videoId: string) {
  const asset = await db.replayAsset.findFirst({
    where: { id: videoId, retreatDateId, retreatDate: { educationalFeatures: true } },
    include: { mediaFile: true },
  });
  if (!asset) throw new Error("NOT_FOUND");
  return getVideoLink(asset);
}

export type ReplayStatus = "none" | "coming" | "available" | "ended";

type ReplayEvent = AccessRules & {
  isRecorded: boolean;
  publishedReplayAssetId: string | null;
};

/** Where one person stands with a replay. `hasVideo` is false once the video has been deleted. */
export function getReplayStatus(
  event: ReplayEvent,
  extendedUntil: Date | null,
  hasVideo: boolean,
  now = new Date()
): { status: ReplayStatus; until: Date | null } {
  if (!event.isRecorded) return { status: "none", until: null };
  const until = getReplayAccessEnd(event, extendedUntil);
  if (!until) return { status: "coming", until: null };
  if (until <= now) return { status: "ended", until };
  // Published before, but the video was withdrawn or deleted.
  return event.publishedReplayAssetId && hasVideo
    ? { status: "available", until }
    : { status: "ended", until: null };
}

async function getPublishedAsset(event: { id: string; publishedReplayAssetId: string | null }) {
  return event.publishedReplayAssetId
    ? db.replayAsset.findFirst({
        where: { id: event.publishedReplayAssetId, retreatDateId: event.id, status: "ready" },
        include: { mediaFile: true },
      })
    : null;
}

/** Replays someone can watch now, by event, with when each ends for them. */
export async function getOpenReplays(userId: string, now = new Date()) {
  const places = await db.retreatOnlineAccessEntitlement.findMany({
    where: {
      userId,
      liveAccessEnabled: true,
      booking: { bookingStatus: { in: [...ACTIVE_BOOKINGS] } },
      retreatDate: {
        educationalFeatures: true,
        status: { not: "cancelled" },
        publishedReplayAssetId: { not: null },
      },
    },
    select: {
      replayExtendedUntil: true,
      retreatDate: {
        select: {
          id: true,
          isRecorded: true,
          replayPublishedAt: true,
          replayAccessDurationDays: true,
          publishedReplayAssetId: true,
          replayAssets: { where: { status: "ready" }, select: { id: true } },
        },
      },
    },
  });
  const open = new Map<string, Date>();
  for (const { retreatDate: event, replayExtendedUntil } of places) {
    const hasVideo = event.replayAssets.some(({ id }) => id === event.publishedReplayAssetId);
    const { status, until } = getReplayStatus(event, replayExtendedUntil, hasVideo, now);
    const known = open.get(event.id);
    if (status === "available" && until && (!known || until > known)) open.set(event.id, until);
  }
  return open;
}

/** The files and replay one booking can open. An expired replay never hides the files. */
export async function getWorkshopLibrary(bookingId: string, userId: string) {
  const { event, entitlement } = await getWorkshopMembership(bookingId, userId);
  const [files, asset] = await Promise.all([listReleasedFiles(event), getPublishedAsset(event)]);
  const replay = getReplayStatus(event, entitlement.replayExtendedUntil, Boolean(asset));
  return {
    title: event.retreatTitleSnapshot,
    timezone: event.timezone,
    ended: hasEnded(event),
    files,
    replay: {
      status: replay.status,
      until: replay.until?.toISOString() || null,
      accessDays: event.replayAccessDurationDays || 0,
    },
  };
}
export type WorkshopLibraryDto = Awaited<ReturnType<typeof getWorkshopLibrary>>;

/** Checks access again each time, then gives a link that stops working after a few hours. */
export async function getMemberReplay(bookingId: string, userId: string) {
  const { event, entitlement } = await getWorkshopMembership(bookingId, userId);
  const asset = await getPublishedAsset(event);
  const { status, until } = getReplayStatus(event, entitlement.replayExtendedUntil, Boolean(asset));
  if (status === "ended") throw new Error("REPLAY_EXPIRED");
  if (status !== "available" || !asset) throw new Error("REPLAY_NOT_READY");
  await assertEventExerciseClearance(userId, event.id);
  const [url, start, messages] = await Promise.all([
    getVideoLink(asset),
    getChatStart(event, asset),
    event.replayChatMode === "hidden"
      ? []
      : db.workshopReplayMessage.findMany({
          where: { retreatDateId: event.id, hidden: false },
          orderBy: [{ sentAt: "asc" }, { id: "asc" }],
        }),
  ]);
  return {
    url,
    until: until!.toISOString(),
    chatMode: event.replayChatMode,
    // Names are left out, because people were told theirs wouldn't be shown.
    chat: messages.map((message) => ({
      id: message.id,
      isHost: message.isHost,
      text: message.text,
      seconds: secondsInto(message.sentAt, start, event.replayChatOffsetSeconds),
    })),
  };
}
export type MemberReplayDto = Awaited<ReturnType<typeof getMemberReplay>>;

/** The public chat as text, for editing or keeping. Private questions are never in the chat. */
export async function exportReplayChat(retreatDateId: string) {
  const event = await requireEducationalEvent(retreatDateId);
  const review = await getReplayReview(retreatDateId);
  return {
    fileName: `${event.retreatSlug}-chat.txt`,
    text: review.chat.messages
      .filter((message) => !message.hidden)
      .map(
        (message) =>
          `${formatVideoTime(message.seconds)}  ${message.isHost ? "Host" : "Attendee"}: ${message.text}`
      )
      .join("\n"),
  };
}
