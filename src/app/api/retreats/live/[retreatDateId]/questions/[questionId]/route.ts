import { apiOk, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { updateWorkshopQuestion } from "@/lib/retreats/workshop-questions";

export const PATCH = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const { retreatDateId, questionId } = await (
      context as { params: Promise<{ retreatDateId: string; questionId: string }> }
    ).params;
    const change = await parseJsonBody<unknown>(request);
    try {
      return apiOk(
        await updateWorkshopQuestion({
          retreatDateId,
          questionId,
          userId: sessionUser!.id,
          change,
        })
      );
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "user" }
);
