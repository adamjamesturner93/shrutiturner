import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { setStatisticsChoice } from "@/lib/privacy/choices";

const schema = z.object({ agreed: z.boolean() });

/** Whether someone's health information may be counted in the anonymous totals. */
export const POST = handleApiRoute(
  async ({ request, sessionUser }) => {
    const { agreed } = await parseBody(request, schema);
    await setStatisticsChoice(sessionUser!.id, agreed);
    return apiOk({ agreed });
  },
  { auth: "user" }
);
