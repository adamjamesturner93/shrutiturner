import { NextResponse } from "next/server";
import { apiCreated, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { authoriseWorkshopUpload, prepareUpload } from "@/lib/retreats/workshop-files";

/** First names the file, then, when the storage library asks, permits sending it straight there. */
export const POST = handleApiRoute(
  async ({ request }, context) => {
    const { id } = await (context as { params: Promise<{ id: string }> }).params;
    const body = await parseJsonBody<{ type?: string } | null>(request);
    try {
      if (body?.type === "blob.generate-presigned-url")
        // The library expects its own format, without this site's usual wrapper.
        return NextResponse.json(await authoriseWorkshopUpload(id, request, body));
      return apiCreated(await prepareUpload(id, body));
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);
