import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { finishOutsideTask, restartWarnings } from "@/lib/privacy/deletion-report";
import { sendPolicyEmails } from "@/lib/privacy/policy-email";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("finish-task"), id: z.string().min(1) }),
  z.object({ action: z.literal("restart-warnings"), id: z.string().min(1) }),
  z.object({ action: z.literal("email-policy") }),
]);

export const POST = handleApiRoute(
  async ({ request, sessionUser }) => {
    const body = await parseBody(request, schema);
    const actor = sessionUser!.id;
    if (body.action === "finish-task") await finishOutsideTask(actor, body.id);
    else if (body.action === "restart-warnings") await restartWarnings(actor, body.id);
    else await sendPolicyEmails(actor);
    return apiOk({ done: true });
  },
  { auth: "owner_admin" }
);
