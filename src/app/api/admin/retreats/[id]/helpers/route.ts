import { apiOk, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import {
  addWorkshopHelper,
  listWorkshopHelpers,
  removeWorkshopHelper,
} from "@/lib/retreats/workshop-helpers";

const eventId = async (context: unknown) =>
  (await (context as { params: Promise<{ id: string }> }).params).id;

export const GET = handleApiRoute(
  async (_request, context) => apiOk(await listWorkshopHelpers(await eventId(context))),
  { auth: "staff_admin" }
);

export const POST = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const body = await parseJsonBody<{ email?: unknown } | null>(request);
    try {
      return apiOk(
        await addWorkshopHelper({
          retreatDateId: await eventId(context),
          actorUserId: sessionUser!.id,
          email: typeof body?.email === "string" ? body.email : "",
        })
      );
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);

export const DELETE = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const body = await parseJsonBody<{ userId?: unknown } | null>(request);
    return apiOk(
      await removeWorkshopHelper({
        retreatDateId: await eventId(context),
        actorUserId: sessionUser!.id,
        userId: typeof body?.userId === "string" ? body.userId : "",
      })
    );
  },
  { auth: "staff_admin" }
);
