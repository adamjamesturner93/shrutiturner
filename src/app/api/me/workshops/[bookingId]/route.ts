import { apiOk, handleApiRoute } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { getWorkshopLibrary } from "@/lib/retreats/workshop-replay";

export const GET = handleApiRoute(
  async ({ sessionUser }, context) => {
    const { bookingId } = await (context as { params: Promise<{ bookingId: string }> }).params;
    try {
      return apiOk(await getWorkshopLibrary(bookingId, sessionUser!.id), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "user" }
);
