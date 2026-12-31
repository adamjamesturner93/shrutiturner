import { connection } from "next/server";
import { handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { getEventManagement, updateEventSales } from "@/lib/retreats/event-management";
import { managementError, refreshEventPages } from "@/lib/retreats/management-route";

type Context = { params: Promise<{ id: string }> };

export const GET = handleApiRoute(
  async (_context, routeContext?: Context) => {
    await connection();
    const { id } = await routeContext!.params;
    try {
      return Response.json(await getEventManagement(id), {
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      throw managementError(error);
    }
  },
  { auth: "staff_admin" }
);

export const PUT = handleApiRoute(
  async ({ request, sessionUser }, routeContext?: Context) => {
    await connection();
    const { id } = await routeContext!.params;
    const changes = await parseJsonBody<unknown>(request);
    try {
      await updateEventSales({ retreatDateId: id, actorUserId: sessionUser!.id, changes });
    } catch (error) {
      throw managementError(error);
    }
    refreshEventPages(id);
    return Response.json({ saved: true });
  },
  { auth: "staff_admin" }
);
