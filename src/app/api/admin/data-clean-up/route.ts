import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { finishOutsideTask, restartWarnings } from "@/lib/privacy/deletion-report";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("finish-task"), id: z.string().min(1) }),
  z.object({ action: z.literal("restart-warnings"), id: z.string().min(1) }),
]);

export const POST = handleApiRoute(
  async ({ request, sessionUser }) => {
    const { action, id } = await parseBody(request, schema);
    if (action === "finish-task") await finishOutsideTask(sessionUser!.id, id);
    else await restartWarnings(sessionUser!.id, id);
    return apiOk({ done: true });
  },
  { auth: "owner_admin" }
);
