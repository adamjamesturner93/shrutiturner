import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { setAttended } from "@/lib/privacy/totals";

const schema = z.object({ attendeeId: z.string().min(1), came: z.boolean() });

/** Says whether someone with a place came to an in-person event. */
export const POST = handleApiRoute(
  async ({ request, sessionUser }) => {
    await setAttended(sessionUser!.id, await parseBody(request, schema));
    return apiOk({ saved: true });
  },
  { auth: "owner_admin" }
);
