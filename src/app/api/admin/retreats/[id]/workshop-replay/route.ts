import { revalidatePath } from "next/cache";
import { apiOk, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { changeReplay, getReplayReview } from "@/lib/retreats/workshop-replay";

type Context = { params: Promise<{ id: string }> };

export const GET = handleApiRoute(
  async (_request, context) => {
    const { id } = await (context as Context).params;
    try {
      return apiOk(await getReplayReview(id), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);

export const PATCH = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const { id } = await (context as Context).params;
    const change = await parseJsonBody<unknown>(request);
    try {
      const review = await changeReplay({
        retreatDateId: id,
        actorUserId: sessionUser!.id,
        change,
      });
      revalidatePath("/dashboard/events");
      return apiOk(review);
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);
