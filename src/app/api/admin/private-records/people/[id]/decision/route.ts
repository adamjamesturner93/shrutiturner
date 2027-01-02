import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { decideWhoItIs, requireRecordsKeeper } from "@/lib/privacy/private-records";

const schema = z.object({ sameAsId: z.string().min(1).optional() });

export const POST = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const keeperId = await requireRecordsKeeper(sessionUser?.id);
    const { id } = await (context as { params: Promise<{ id: string }> }).params;
    const { sameAsId } = await parseBody(request, schema);
    return apiOk(await decideWhoItIs(keeperId, id, sameAsId));
  },
  { auth: "owner_admin" }
);
