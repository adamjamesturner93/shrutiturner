import "server-only";
import { BlobNotFoundError, del, head, issueSignedToken, presignUrl } from "@vercel/blob";
import { handleUploadPresigned, type HandleUploadPresignedBody } from "@vercel/blob/client";
import type { MediaFile } from "@prisma/client";

// Private files in Vercel Blob. Nothing here decides who may see a file: callers check first.

const HOUR_MS = 60 * 60 * 1000;
const MB = 1024 * 1024;

const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
};
const VIDEO_TYPES: Record<string, string> = { mp4: "video/mp4" };
const MAX_FILE_BYTES = 100 * MB;
const MAX_VIDEO_BYTES = 5 * 1024 * MB;

export function isStorageConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

function assertConfigured() {
  if (!isStorageConfigured()) throw new Error("STORAGE_NOT_CONFIGURED");
}

/** The type comes from the file's ending, never from what the browser claims. */
export function getUploadRules(fileName: string, kind: "file" | "video") {
  const ending = fileName.split(".").pop()?.toLowerCase() || "";
  const types = kind === "video" ? VIDEO_TYPES : FILE_TYPES;
  const contentType = Object.hasOwn(types, ending) ? types[ending] : null;
  return contentType
    ? { contentType, maximumBytes: kind === "video" ? MAX_VIDEO_BYTES : MAX_FILE_BYTES }
    : null;
}

/** Lets a browser send this one file straight to storage. */
export async function authoriseUpload(
  request: Request,
  body: unknown,
  findFile: (pathname: string) => Promise<{ contentType: string; maximumBytes: number } | null>
) {
  assertConfigured();
  return handleUploadPresigned({
    request,
    body: body as HandleUploadPresignedBody,
    // The library won't run without a key for its "upload finished" messages. Vercel doesn't supply
    // one, and none are used here: finishUpload asks storage instead. Any sent would be refused.
    webhookPublicKey: "unused",
    getSignedToken: async (pathname) => {
      const file = await findFile(pathname);
      if (!file) throw new Error("NOT_FOUND");
      const limits = {
        allowedContentTypes: [file.contentType],
        maximumSizeInBytes: file.maximumBytes,
        validUntil: Date.now() + 6 * HOUR_MS,
      };
      return {
        token: await issueSignedToken({ pathname, operations: ["put"], ...limits }),
        urlOptions: { ...limits, access: "private", addRandomSuffix: false, allowOverwrite: false },
      };
    },
  });
}

/** The size of a stored file, or null if it never arrived. */
export async function getStoredFileSize(pathname: string) {
  assertConfigured();
  try {
    return (await head(pathname)).size;
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    throw error;
  }
}

/** A link to one private file that stops working after `seconds`. */
export async function getFileLink(
  file: Pick<MediaFile, "pathname">,
  seconds: number
): Promise<string> {
  assertConfigured();
  const validUntil = Date.now() + seconds * 1000;
  const token = await issueSignedToken({
    pathname: file.pathname,
    operations: ["get"],
    validUntil,
  });
  const { presignedUrl } = await presignUrl(token, {
    operation: "get",
    pathname: file.pathname,
    access: "private",
    validUntil,
  });
  return presignedUrl;
}

export async function deleteStoredFile(pathname: string) {
  assertConfigured();
  await del(pathname);
}
