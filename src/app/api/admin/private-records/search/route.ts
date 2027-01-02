import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { requireRecordsKeeper, searchPrivateRecords } from "@/lib/privacy/private-records";

const schema = z.object({ query: z.string().max(200) });

/** A POST, so that names and email addresses stay out of web addresses and request logs. */
export const POST = handleApiRoute(
  async ({ request, sessionUser }) => {
    await requireRecordsKeeper(sessionUser?.id);
    const { query } = await parseBody(request, schema);
    return apiOk(await searchPrivateRecords(query));
  },
  { auth: "owner_admin" }
);
