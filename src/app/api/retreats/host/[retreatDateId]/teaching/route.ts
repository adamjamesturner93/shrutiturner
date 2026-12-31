import { apiOk, badRequest, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { startLiveCaptions, updateAttendeeMicrophones } from "@/lib/retreats/live-service";
import { teachingError } from "@/lib/retreats/teaching-route";

/** Host controls that only educational workshops have. */
export const PATCH = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const { retreatDateId } = await (context as { params: Promise<{ retreatDateId: string }> })
      .params;
    const body = await parseJsonBody<{ attendeesMayUnmute?: unknown; captions?: unknown } | null>(
      request
    );
    const userId = sessionUser!.id;
    try {
      if (typeof body?.attendeesMayUnmute === "boolean") {
        const { attendeesMayUnmute, dailySyncStatus } = await updateAttendeeMicrophones({
          retreatDateId,
          userId,
          attendeesMayUnmute: body.attendeesMayUnmute,
        });
        return apiOk({ attendeesMayUnmute, dailySyncStatus });
      }
      if (body?.captions === "start") {
        await startLiveCaptions(retreatDateId, userId);
        return apiOk({ captions: "started" });
      }
    } catch (error) {
      throw teachingError(error);
    }
    throw badRequest("Choose a change to make.");
  },
  { auth: "user" }
);
