import "server-only";
import type { Prisma, RetreatDate } from "@prisma/client";
import { buildAbsoluteUrl } from "@/lib/app-url";
import {
  deleteRecording,
  listRoomRecordings,
  startPresenterRecording,
  stopRoomRecording,
} from "@/lib/daily/service";
import { db } from "@/lib/db";
import { RECORDING_RETENTION_DAYS } from "@/lib/retreats/educational-settings";
import { eventNotice, sendOnce } from "@/lib/retreats/event-emails";
import { retreatRoomExpiresAt } from "@/lib/retreats/live-window";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";
import { deleteStoredFile } from "@/lib/storage";

const DAY_MS = 24 * 60 * 60 * 1000;
const WARNING_DAYS = 30;
/** Shruti always gets at least this long to download a video, even if the warning went out late. */
const NOTICE_DAYS = 14;

/** Statuses a late message from Daily must not change. */
const GONE = ["delete_pending", "deleted", "delete_failed"] as const;

export const keepUntil = (from: Date) =>
  new Date(from.getTime() + RECORDING_RETENTION_DAYS * DAY_MS);

const dailyStatus = (error: unknown) =>
  Number(/^DAILY_[A-Z_]+:(\d+)/.exec(error instanceof Error ? error.message : "")?.[1] || 0);

const adminUrl = (retreatDateId: string) =>
  buildAbsoluteUrl(`/admin/retreats/${retreatDateId}?section=delivery`);

type EventRow = Pick<RetreatDate, "id" | "retreatTitleSnapshot">;

/** Marks recording as failed and tells Shruti, once per failure. */
async function reportRecordingFailure(event: EventRow) {
  const { count } = await db.retreatDate.updateMany({
    where: { id: event.id, liveRecordingState: { not: "failed" } },
    data: { liveRecordingState: "failed" },
  });
  if (!count) return;
  const title = event.retreatTitleSnapshot;
  await sendRetreatOperationalEmail(
    eventNotice({
      subject: `Recording problem: ${title}`,
      heading: "Recording has stopped or didn’t start",
      paragraphs: [
        `${title} isn't being recorded at the moment.`,
        "If the workshop is still going, press “Record” in the live room to try again. If it has finished, you can upload a replacement video, and anything recorded before the problem is kept.",
      ],
      button: { label: "Open the workshop", url: adminUrl(event.id) },
      templateKey: "workshop-recording-failed",
      metadata: { retreatDateId: event.id },
    })
  ).catch((error) => console.error("Could not tell the coach about a failed recording", error));
}

async function saveRecording(input: {
  retreatDateId: string;
  roomName: string;
  recordingId: string;
  status: "processing" | "ready" | "sync_failed";
  startedAt: Date | null;
  durationSeconds: number | null;
  error?: string | null;
}) {
  const completedAt =
    input.startedAt && input.durationSeconds !== null
      ? new Date(input.startedAt.getTime() + input.durationSeconds * 1000)
      : null;
  const details = {
    status: input.status,
    syncError: input.error || null,
    ...(input.startedAt ? { startedAt: input.startedAt } : {}),
    ...(completedAt ? { completedAt } : {}),
  };
  await db.replayAsset.createMany({
    data: [
      {
        ...details,
        resourceType: "retreat_date",
        retreatDateId: input.retreatDateId,
        dailyRoomName: input.roomName,
        dailyRecordingId: input.recordingId,
        deleteAfterAt: keepUntil(completedAt || input.startedAt || new Date()),
      },
    ],
    skipDuplicates: true,
  });
  await db.replayAsset.updateMany({
    where: {
      dailyRecordingId: input.recordingId,
      // Daily can repeat or reorder messages. A finished video never goes back to processing.
      status: { notIn: input.status === "ready" ? [...GONE] : [...GONE, "ready"] },
    },
    data: details,
  });
}

/**
 * Starts recording. When the room asks by itself it only does so once per workshop, so rejoining
 * can't restart a recording a host chose to stop.
 */
export async function startWorkshopRecording(input: {
  retreatDateId: string;
  automatic: boolean;
  lastAttempt: boolean;
}) {
  const event = await db.retreatDate.findUniqueOrThrow({ where: { id: input.retreatDateId } });
  if (!event.educationalFeatures || !event.isRecorded) throw new Error("FORBIDDEN");
  if (event.liveRoomState !== "started" || !event.dailyRoomName) throw new Error("ROOM_NOT_READY");
  if (input.automatic) {
    if (!event.recordingAutoStart) return event.liveRecordingState;
    const claim = await db.retreatDate.updateMany({
      where: { id: event.id, liveRecordingState: "idle" },
      data: { liveRecordingState: "recording" },
    });
    if (!claim.count)
      return (await db.retreatDate.findUniqueOrThrow({ where: { id: event.id } }))
        .liveRecordingState;
  }

  let recordingId: string | null = null;
  try {
    const secondsLeft = (retreatRoomExpiresAt(event.endsAt).getTime() - Date.now()) / 1000;
    ({ recordingId } = await startPresenterRecording(event.dailyRoomName, secondsLeft));
  } catch (error) {
    const alreadyRecording =
      dailyStatus(error) === 400 && /active stream|already/i.test((error as Error).message);
    if (!alreadyRecording) {
      if (!input.lastAttempt) {
        // Daily refuses for the first few seconds after a room fills. The room will ask again.
        if (input.automatic)
          await db.retreatDate.updateMany({
            where: { id: event.id, liveRecordingState: "recording" },
            data: { liveRecordingState: "idle" },
          });
        throw new Error("ROOM_NOT_READY");
      }
      await reportRecordingFailure(event);
      throw error;
    }
  }
  if (recordingId)
    await saveRecording({
      retreatDateId: event.id,
      roomName: event.dailyRoomName,
      recordingId,
      status: "processing",
      startedAt: new Date(),
      durationSeconds: null,
    });
  await db.retreatDate.update({
    where: { id: event.id },
    data: { liveRecordingState: "recording" },
  });
  return "recording" as const;
}

export async function stopWorkshopRecording(retreatDateId: string) {
  const event = await db.retreatDate.findUniqueOrThrow({ where: { id: retreatDateId } });
  if (!event.educationalFeatures || !event.dailyRoomName) throw new Error("FORBIDDEN");
  try {
    await stopRoomRecording(event.dailyRoomName);
  } catch (error) {
    // Nothing was running, for example because everyone had already left.
    if (![400, 404].includes(dailyStatus(error))) throw error;
  }
  await db.retreatDate.updateMany({
    where: { id: event.id, liveRecordingState: "recording" },
    data: { liveRecordingState: "stopped" },
  });
  return "stopped" as const;
}

/** Handles Daily's messages for educational workshops. Returns false for any other room. */
export async function handleWorkshopRecordingEvent(input: {
  roomName: string;
  recordingId: string | null;
  failed: boolean;
  startedAt: Date | null;
  durationSeconds: number | null;
  error: string | null;
}) {
  const event = await db.retreatDate.findFirst({
    where: { dailyRoomName: input.roomName, educationalFeatures: true },
  });
  if (!event) return false;
  if (input.recordingId)
    await saveRecording({
      ...input,
      recordingId: input.recordingId,
      retreatDateId: event.id,
      status: input.failed ? "sync_failed" : "ready",
    });
  if (input.failed) {
    await reportRecordingFailure(event);
    return true;
  }
  // Daily can stop by itself, for example when a room empties. Don't keep saying it is recording.
  const newest = await db.replayAsset.findFirst({
    where: { retreatDateId: event.id, dailyRecordingId: { not: null } },
    orderBy: { startedAt: "desc" },
  });
  if (newest && newest.dailyRecordingId === input.recordingId)
    await db.retreatDate.updateMany({
      where: { id: event.id, liveRecordingState: "recording" },
      data: { liveRecordingState: "stopped" },
    });
  return true;
}

/** Asks Daily what it has, in case a message never arrived. */
export async function syncWorkshopRecordings(event: Pick<RetreatDate, "id" | "dailyRoomName">) {
  if (!event.dailyRoomName) return;
  for (const recording of await listRoomRecordings(event.dailyRoomName))
    await saveRecording({
      ...recording,
      retreatDateId: event.id,
      roomName: event.dailyRoomName,
      status:
        recording.status === "finished"
          ? "ready"
          : recording.status === "in-progress"
            ? "processing"
            : "sync_failed",
    });
}

/** Deletes a video for good, and the chat kept with it once no video is left. */
export async function deleteWorkshopVideo(assetId: string) {
  const asset = await db.replayAsset.update({
    where: { id: assetId },
    data: { status: "delete_pending" },
    include: { mediaFile: true },
  });
  try {
    if (asset.dailyRecordingId) await deleteRecording(asset.dailyRecordingId);
    if (asset.mediaFile) await deleteStoredFile(asset.mediaFile.pathname);
  } catch (error) {
    await db.replayAsset.update({
      where: { id: asset.id },
      data: {
        status: "delete_failed",
        syncError: error instanceof Error ? error.message : "Delete failed",
      },
    });
    throw error;
  }
  await db.$transaction(async (tx) => {
    await tx.replayAsset.update({
      where: { id: asset.id },
      data: { status: "deleted", deletedAt: new Date(), syncError: null },
    });
    if (asset.mediaFileId) await tx.mediaFile.delete({ where: { id: asset.mediaFileId } });
    if (!asset.retreatDateId) return;
    await tx.retreatDate.updateMany({
      where: { id: asset.retreatDateId, publishedReplayAssetId: asset.id },
      data: { publishedReplayAssetId: null },
    });
    const left = await tx.replayAsset.count({
      where: { retreatDateId: asset.retreatDateId, status: { not: "deleted" } },
    });
    if (!left)
      await tx.workshopReplayMessage.deleteMany({ where: { retreatDateId: asset.retreatDateId } });
  });
}

const educational = {
  retreatDate: { educationalFeatures: true },
} satisfies Prisma.ReplayAssetWhereInput;

/** Daily: catches up with Daily, warns before videos are deleted, then deletes what is due. */
export async function maintainWorkshopRecordings(now = new Date()) {
  const result = { checked: 0, warned: 0, deleted: 0, questionsDeleted: 0, failed: 0 };
  const attempt = async (label: string, id: string, run: () => Promise<unknown>) => {
    try {
      await run();
      return true;
    } catch (error) {
      result.failed += 1;
      console.error(label, { id, error });
      return false;
    }
  };

  const unsettled = await db.retreatDate.findMany({
    where: {
      educationalFeatures: true,
      isRecorded: true,
      dailyRoomName: { not: null },
      endsAt: { lt: now },
      OR: [
        { endsAt: { gt: new Date(now.getTime() - 3 * DAY_MS) } },
        { replayAssets: { some: { status: "processing" } } },
      ],
    },
  });
  for (const event of unsettled)
    if (
      await attempt("Could not check a workshop's recordings", event.id, () =>
        syncWorkshopRecordings(event)
      )
    )
      result.checked += 1;

  const expiring = await db.replayAsset.findMany({
    where: {
      ...educational,
      status: { in: ["ready", "sync_failed", "processing"] },
      deletionWarnedAt: null,
      deleteAfterAt: { lte: new Date(now.getTime() + WARNING_DAYS * DAY_MS) },
    },
    include: { retreatDate: true },
    orderBy: { deleteAfterAt: "asc" },
  });
  for (const event of new Map(expiring.map((asset) => [asset.retreatDateId, asset])).keys()) {
    const assets = expiring.filter((asset) => asset.retreatDateId === event);
    const { retreatTitleSnapshot: title, timezone } = assets[0].retreatDate!;
    const earliest = new Date(
      Math.max(assets[0].deleteAfterAt!.getTime(), now.getTime() + NOTICE_DAYS * DAY_MS)
    );
    const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: timezone });
    const warned = await attempt(
      "Could not warn about recordings being deleted",
      event!,
      async () => {
        await sendOnce(
          `recording-deletion:${assets.map((asset) => asset.id).join(",")}`,
          event!,
          () =>
            sendRetreatOperationalEmail(
              eventNotice({
                subject: `Download by ${day.format(earliest)}: ${title}`,
                heading: "A workshop recording is about to be deleted",
                paragraphs: [
                  `Recordings are kept for 12 months. ${assets.length === 1 ? "A video" : `${assets.length} videos`} from ${title} will be deleted from ${day.format(earliest)}.`,
                  "If you'd like to keep a copy, download it before then. Nobody will be able to watch it on the website afterwards.",
                ],
                button: { label: "Download the recording", url: adminUrl(event!) },
                templateKey: "workshop-recording-deletion",
                metadata: { retreatDateId: event! },
              })
            )
        );
        await db.replayAsset.updateMany({
          where: { id: { in: assets.map((asset) => asset.id) } },
          data: { deletionWarnedAt: now },
        });
      }
    );
    if (warned) result.warned += assets.length;
  }

  const due = await db.replayAsset.findMany({
    where: {
      ...educational,
      status: { in: ["ready", "sync_failed", "processing", "delete_pending", "delete_failed"] },
      OR: [
        {
          deleteAfterAt: { lte: now },
          deletionWarnedAt: { lte: new Date(now.getTime() - NOTICE_DAYS * DAY_MS) },
        },
        // Shruti already asked for these to go.
        { status: { in: ["delete_pending", "delete_failed"] } },
      ],
    },
    select: { id: true },
  });
  for (const asset of due)
    if (
      await attempt("Could not delete an expired recording", asset.id, () =>
        deleteWorkshopVideo(asset.id)
      )
    )
      result.deleted += 1;

  const oldQuestions = await db.workshopQuestion.deleteMany({
    where: {
      retreatDate: {
        educationalFeatures: true,
        endsAt: { lt: new Date(now.getTime() - RECORDING_RETENTION_DAYS * DAY_MS) },
      },
    },
  });
  result.questionsDeleted = oldQuestions.count;

  const abandoned = await db.mediaFile.findMany({
    where: {
      resources: { none: {} },
      replayAsset: null,
      createdAt: { lt: new Date(now.getTime() - 2 * DAY_MS) },
    },
  });
  for (const file of abandoned)
    await attempt("Could not remove an unused file", file.id, async () => {
      await deleteStoredFile(file.pathname);
      await db.mediaFile.delete({ where: { id: file.id } });
    });
  if (result.failed) throw new Error(`WORKSHOP_RECORDING_MAINTENANCE_FAILED:${result.failed}`);
  return result;
}
