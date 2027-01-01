import { requestJson } from "@/lib/api/request";
import { formatFileSize } from "@/lib/retreats/replay-format";
import type { PreparedUploadDto } from "@/lib/retreats/workshop-files";

/** Sends a file straight from the browser to private storage, and returns its ID. */
export async function uploadWorkshopFile(
  retreatId: string,
  file: File,
  kind: "file" | "video",
  onProgress: (percentage: number) => void
) {
  const endpoint = `/api/admin/retreats/${retreatId}/files/upload`;
  const prepared = await requestJson<PreparedUploadDto>(endpoint, "POST", {
    fileName: file.name,
    kind,
  });
  if (file.size > prepared.maximumBytes)
    throw new Error(`Choose a file smaller than ${formatFileSize(prepared.maximumBytes)}.`);
  const { uploadPresigned } = await import("@vercel/blob/client");
  try {
    await uploadPresigned(prepared.pathname, file, {
      access: "private",
      handleUploadUrl: endpoint,
      contentType: prepared.contentType,
      // Large files go in parts, so a dropped connection doesn't start again from nothing.
      multipart: file.size > 20 * 1024 * 1024,
      onUploadProgress: ({ percentage }) => onProgress(Math.round(percentage)),
    });
  } catch (error) {
    console.error("Upload failed", error);
    throw new Error("The upload didn’t finish. Check your connection and try again.");
  }
  return prepared.fileId;
}
