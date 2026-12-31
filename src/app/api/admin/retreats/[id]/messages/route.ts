import { after, connection } from "next/server";
import { handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { continueEventMessage, createEventMessage } from "@/lib/retreats/event-messages";
import { managementError } from "@/lib/retreats/management-route";

export const POST = handleApiRoute(
  async ({ request, sessionUser }, routeContext?: { params: Promise<{ id: string }> }) => {
    await connection();
    const { id } = await routeContext!.params;
    const body = await parseJsonBody<{ subject?: unknown; body?: unknown }>(request);
    try {
      const message = await createEventMessage({
        retreatDateId: id,
        actorUserId: sessionUser!.id,
        subject: typeof body.subject === "string" ? body.subject : "",
        body: typeof body.body === "string" ? body.body : "",
      });
      // The daily job picks up anyone still waiting, for example if this is cut short.
      after(() => continueEventMessage(message.id, 120_000));
      return Response.json({ id: message.id });
    } catch (error) {
      throw managementError(error);
    }
  },
  { auth: "staff_admin" }
);
