import { after, connection } from "next/server";
import { handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { rescheduleEvent } from "@/lib/retreats/event-management";
import { continueEventMessage } from "@/lib/retreats/event-messages";
import { managementError, refreshEventPages } from "@/lib/retreats/management-route";

export const POST = handleApiRoute(
  async ({ request, sessionUser }, routeContext?: { params: Promise<{ id: string }> }) => {
    await connection();
    const { id } = await routeContext!.params;
    const { preview, ...change } = await parseJsonBody<{ preview?: unknown }>(request);
    try {
      const result = await rescheduleEvent({
        retreatDateId: id,
        actorUserId: sessionUser!.id,
        change,
        // Moves the event only when asked to outright.
        preview: preview !== false,
      });
      const { messageId } = result;
      // The daily job picks up anyone still waiting, for example if this is cut short.
      if (messageId) after(() => continueEventMessage(messageId, 120_000));
      if (preview === false) refreshEventPages(id);
      return Response.json(result);
    } catch (error) {
      throw managementError(error);
    }
  },
  { auth: "staff_admin" }
);
