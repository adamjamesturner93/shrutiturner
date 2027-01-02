import "server-only";
import { randomUUID } from "node:crypto";
import { WorkshopResourceRelease, type Prisma, type RetreatDate } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { getBookingAccess } from "@/lib/retreats/live-service";
import {
  authoriseUpload,
  deleteStoredFile,
  getFileLink,
  getStoredFileSize,
  getUploadRules,
  isStorageConfigured,
} from "@/lib/storage";

const LINK_SECONDS = 5 * 60;

export async function requireEducationalEvent(retreatDateId: string) {
  const event = await db.retreatDate.findUnique({ where: { id: retreatDateId } });
  if (!event) throw new Error("NOT_FOUND");
  if (!event.educationalFeatures) throw new Error("NOT_EDUCATIONAL_WORKSHOP");
  return event;
}

export const hasEnded = (event: Pick<RetreatDate, "endsAt" | "liveRoomState">, now = new Date()) =>
  event.liveRoomState === "ended" || event.endsAt <= now;

type ReleaseRule = { release: WorkshopResourceRelease; releaseAt: Date | null };

export function isReleased(
  file: ReleaseRule,
  event: Pick<RetreatDate, "endsAt" | "liveRoomState">,
  now = new Date()
) {
  if (file.release === "at_booking") return true;
  if (file.release === "after_event") return hasEnded(event, now);
  return Boolean(file.releaseAt && file.releaseAt <= now);
}

const fileInclude = { mediaFile: true } as const;
type FileRow = Prisma.WorkshopResourceGetPayload<{ include: typeof fileInclude }>;

const order = [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }];

function describe(file: FileRow) {
  return {
    id: file.id,
    title: file.title,
    fileName: file.mediaFile.fileName,
    sizeBytes: file.mediaFile.sizeBytes === null ? null : Number(file.mediaFile.sizeBytes),
  };
}

export async function listWorkshopFiles(retreatDateId: string) {
  const event = await requireEducationalEvent(retreatDateId);
  const files = await db.workshopResource.findMany({
    where: { retreatDateId },
    include: fileInclude,
    orderBy: order,
  });
  return {
    storageReady: isStorageConfigured(),
    timezone: event.timezone,
    files: files.map((file) => ({
      ...describe(file),
      release: file.release,
      releaseAt: file.releaseAt?.toISOString() || null,
      released: isReleased(file, event),
    })),
  };
}
export type WorkshopFilesDto = Awaited<ReturnType<typeof listWorkshopFiles>>;

const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  kind: z.enum(["file", "video"]),
});

/** Records a file that is about to be sent, and says where in storage it goes. */
export async function prepareUpload(retreatDateId: string, input: unknown) {
  await requireEducationalEvent(retreatDateId);
  if (!isStorageConfigured()) throw new Error("STORAGE_NOT_CONFIGURED");
  const { fileName, kind } = uploadSchema.parse(input);
  const rules = getUploadRules(fileName, kind);
  if (!rules) throw new Error(kind === "video" ? "VIDEO_TYPE" : "FILE_TYPE");
  const safeName = fileName.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-100);
  const file = await db.mediaFile.create({
    data: {
      pathname: `workshops/${retreatDateId}/${randomUUID()}/${safeName}`,
      fileName,
      contentType: rules.contentType,
    },
  });
  return {
    fileId: file.id,
    pathname: file.pathname,
    contentType: rules.contentType,
    maximumBytes: rules.maximumBytes,
  };
}
export type PreparedUploadDto = Awaited<ReturnType<typeof prepareUpload>>;

export async function authoriseWorkshopUpload(
  retreatDateId: string,
  request: Request,
  body: unknown
) {
  await requireEducationalEvent(retreatDateId);
  return authoriseUpload(request, body, async (pathname) => {
    if (!pathname.startsWith(`workshops/${retreatDateId}/`)) return null;
    const file = await db.mediaFile.findFirst({ where: { pathname, uploadedAt: null } });
    if (!file) return null;
    return getUploadRules(file.fileName, file.contentType.startsWith("video/") ? "video" : "file");
  });
}

/** Checks with storage that the whole file arrived, rather than trusting the browser. */
export async function finishUpload(retreatDateId: string, fileId: string) {
  const file = await db.mediaFile.findFirst({
    where: { id: fileId, pathname: { startsWith: `workshops/${retreatDateId}/` } },
    include: { resources: { select: { id: true } }, replayAsset: { select: { id: true } } },
  });
  if (!file || file.resources.length || file.replayAsset) throw new Error("NOT_FOUND");
  const size = await getStoredFileSize(file.pathname);
  if (!size) throw new Error("UPLOAD_INCOMPLETE");
  return db.mediaFile.update({
    where: { id: file.id },
    data: { sizeBytes: size, uploadedAt: new Date() },
  });
}

const titleField = z.string().trim().min(1).max(200);
const releaseField = z.nativeEnum(WorkshopResourceRelease);
const addSchema = z.object({ fileId: z.string().min(1), title: titleField });

/** New files stay hidden until Shruti chooses when people can open them. */
export async function addWorkshopFile(retreatDateId: string, input: unknown) {
  await requireEducationalEvent(retreatDateId);
  const { fileId, title } = addSchema.parse(input);
  const file = await finishUpload(retreatDateId, fileId);
  const last = await db.workshopResource.aggregate({
    where: { retreatDateId },
    _max: { sortOrder: true },
  });
  await db.workshopResource.create({
    data: {
      retreatDateId,
      mediaFileId: file.id,
      title,
      sortOrder: (last._max.sortOrder ?? -1) + 1,
    },
  });
  return listWorkshopFiles(retreatDateId);
}

const changeSchema = z
  .object({
    title: titleField,
    release: releaseField,
    releaseAt: z.iso.datetime().nullable(),
    move: z.enum(["up", "down"]),
  })
  .partial()
  .strict();

/** For a manual file, any `releaseAt` shares it now and null hides it. */
export async function updateWorkshopFile(retreatDateId: string, id: string, input: unknown) {
  await requireEducationalEvent(retreatDateId);
  const change = changeSchema.parse(input);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "RetreatDate" WHERE "id" = ${retreatDateId} FOR UPDATE`;
    const files = await tx.workshopResource.findMany({ where: { retreatDateId }, orderBy: order });
    const index = files.findIndex((file) => file.id === id);
    if (index < 0) throw new Error("NOT_FOUND");
    if (change.move) {
      const target = index + (change.move === "up" ? -1 : 1);
      if (target < 0 || target >= files.length) return;
      [files[index], files[target]] = [files[target], files[index]];
      for (const [sortOrder, file] of files.entries())
        await tx.workshopResource.update({ where: { id: file.id }, data: { sortOrder } });
      return;
    }
    const release = change.release ?? files[index].release;
    let releaseAt = files[index].releaseAt;
    // Changing the rule starts afresh, so an old time can't release a file early.
    if (change.release && change.release !== files[index].release) releaseAt = null;
    if (change.releaseAt !== undefined)
      releaseAt = change.releaseAt
        ? release === "manual"
          ? new Date()
          : new Date(change.releaseAt)
        : null;
    if (release === "scheduled" && !releaseAt) throw new Error("RELEASE_TIME_REQUIRED");
    await tx.workshopResource.update({
      where: { id },
      data: {
        ...(change.title ? { title: change.title } : {}),
        release,
        releaseAt: release === "scheduled" || release === "manual" ? releaseAt : null,
      },
    });
  });
  return listWorkshopFiles(retreatDateId);
}

export async function removeWorkshopFile(retreatDateId: string, id: string) {
  await requireEducationalEvent(retreatDateId);
  const file = await db.workshopResource.findFirst({ where: { id, retreatDateId } });
  if (!file) throw new Error("NOT_FOUND");
  const orphan = await db.$transaction(async (tx) => {
    await tx.workshopResource.delete({ where: { id } });
    // A repeat of this workshop may use the same file.
    if (await tx.workshopResource.count({ where: { mediaFileId: file.mediaFileId } })) return null;
    return tx.mediaFile.findUnique({ where: { id: file.mediaFileId } });
  });
  if (orphan)
    try {
      await deleteStoredFile(orphan.pathname);
      await db.mediaFile.delete({ where: { id: orphan.id } });
    } catch (error) {
      // The daily job tries again.
      console.error("Could not delete a removed file yet", { fileId: orphan.id, error });
    }
  return listWorkshopFiles(retreatDateId);
}

export async function getAdminFileLink(retreatDateId: string, id: string) {
  const file = await db.workshopResource.findFirst({
    where: { id, retreatDateId, retreatDate: { educationalFeatures: true } },
    include: fileInclude,
  });
  if (!file) throw new Error("NOT_FOUND");
  return getFileLink(file.mediaFile, LINK_SECONDS);
}

/** Someone's booking for an educational workshop that is going ahead or has happened. */
export async function getWorkshopMembership(bookingId: string, userId: string) {
  const { booking, entitlement } = await getBookingAccess(bookingId, userId);
  const event = booking.retreatDate;
  if (!event.educationalFeatures) throw new Error("NOT_EDUCATIONAL_WORKSHOP");
  if (event.status === "cancelled" || !entitlement?.liveAccessEnabled) throw new Error("FORBIDDEN");
  return { event, entitlement };
}

export async function listReleasedFiles(event: RetreatDate) {
  const files = await db.workshopResource.findMany({
    where: { retreatDateId: event.id },
    include: fileInclude,
    orderBy: order,
  });
  return files.filter((file) => isReleased(file, event)).map(describe);
}

export async function getMemberFileLink(bookingId: string, userId: string, id: string) {
  const { event } = await getWorkshopMembership(bookingId, userId);
  const file = await db.workshopResource.findFirst({
    where: { id, retreatDateId: event.id },
    include: fileInclude,
  });
  if (!file || !isReleased(file, event)) throw new Error("NOT_FOUND");
  return getFileLink(file.mediaFile, LINK_SECONDS);
}

/** A repeated workshop starts with the same files, sharing the stored copies. */
export async function copyWorkshopFiles(
  tx: Prisma.TransactionClient,
  source: Pick<RetreatDate, "id" | "startsAt">,
  target: Pick<RetreatDate, "id" | "startsAt">
) {
  const files = await tx.workshopResource.findMany({
    where: { retreatDateId: source.id },
    orderBy: order,
  });
  const shift = target.startsAt.getTime() - source.startsAt.getTime();
  await tx.workshopResource.createMany({
    data: files.map((file, sortOrder) => ({
      retreatDateId: target.id,
      mediaFileId: file.mediaFileId,
      title: file.title,
      release: file.release,
      // Kept the same distance from the workshop. A file shared by hand has to be shared again.
      releaseAt:
        file.release === "scheduled" && file.releaseAt
          ? new Date(file.releaseAt.getTime() + shift)
          : null,
      sortOrder,
    })),
  });
}
