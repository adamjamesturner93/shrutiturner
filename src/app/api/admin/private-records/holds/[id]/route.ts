import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { updateLegalHold } from "@/lib/privacy/holds";
import { requireRecordsKeeper } from "@/lib/privacy/private-records";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("review"), reviewOn: z.iso.date("Choose a review date.") }),
  z.object({
    action: z.literal("lift"),
    reason: z.string().trim().min(5, "Add a few words about why it's being lifted.").max(1000),
  }),
]);

export const POST = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const keeperId = await requireRecordsKeeper(sessionUser?.id);
    const { id } = await (context as { params: Promise<{ id: string }> }).params;
    return apiOk(await updateLegalHold(keeperId, id, await parseBody(request, schema)));
  },
  { auth: "owner_admin" }
);
