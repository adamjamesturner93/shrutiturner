import { apiCreated, apiOk, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { addWorkshopFile, listWorkshopFiles } from "@/lib/retreats/workshop-files";

type Context = { params: Promise<{ id: string }> };

export const GET = handleApiRoute(
  async (_request, context) => {
    const { id } = await (context as Context).params;
    try {
      return apiOk(await listWorkshopFiles(id), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);

export const POST = handleApiRoute(
  async ({ request }, context) => {
    const { id } = await (context as Context).params;
    const body = await parseJsonBody<unknown>(request);
    try {
      return apiCreated(await addWorkshopFile(id, body));
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);
