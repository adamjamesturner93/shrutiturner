import { revalidatePath, revalidateTag } from "next/cache";
import { ZodError } from "zod";
import {
  apiOk,
  badRequest,
  conflict,
  handleApiRoute,
  notFound,
  parseJsonBody,
  upstreamFailure,
} from "@/lib/api/route";
import { updateEducationalSettings } from "@/lib/retreats/educational-service";

const CONFLICTS: Record<string, string> = {
  NOT_EDUCATIONAL_WORKSHOP: "These settings are only for educational workshops.",
  EVENT_FINISHED: "This workshop has finished or was cancelled, so its settings can't change.",
  CAPACITY_ABOVE_ROOM: "That is more tickets than the live room can hold after reserved places.",
  CAPACITY_BELOW_BOOKINGS: "That is fewer tickets than have already been booked.",
  RESERVED_BELOW_HELPERS: "Keep a place for yourself and each helper, or remove a helper first.",
  RECORDING_PROMISED_OFF:
    "People have booked on the understanding that this workshop won't be recorded, so recording can't be switched on.",
  REPLAY_PROMISED:
    "People have booked with replay access, so recording can't be switched off and the replay period can't be shortened.",
};

export const PUT = handleApiRoute(
  async ({ request, sessionUser }, handlerContext) => {
    const { id } = await (handlerContext as { params: Promise<{ id: string }> }).params;
    const settings = await parseJsonBody<unknown>(request);
    try {
      const detail = await updateEducationalSettings({
        retreatDateId: id,
        actorUserId: sessionUser!.id,
        settings,
      });
      revalidatePath(`/admin/retreats/${id}`);
      revalidatePath(`/retreats/${detail.retreatSlug}`);
      revalidatePath("/retreats");
      revalidateTag("retreats-public", "max");
      return apiOk(detail);
    } catch (error) {
      if (error instanceof ZodError)
        throw badRequest("Check the workshop settings.", { issues: error.issues });
      const message = error instanceof Error ? error.message : "";
      if (message === "NOT_FOUND") throw notFound("Workshop not found.");
      if (CONFLICTS[message]) throw conflict(CONFLICTS[message]);
      if (message.startsWith("DAILY_"))
        throw upstreamFailure("The live room could not be enlarged, so nothing was saved.");
      throw error;
    }
  },
  { auth: "staff_admin" }
);
