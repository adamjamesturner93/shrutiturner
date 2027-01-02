import { apiOk, handleApiRoute } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { getReviewVideoLink } from "@/lib/retreats/workshop-replay";

export const GET = handleApiRoute(
  async (_request, context) => {
    const { id, videoId } = await (context as { params: Promise<{ id: string; videoId: string }> })
      .params;
    try {
      return apiOk(
        { url: await getReviewVideoLink(id, videoId) },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);
