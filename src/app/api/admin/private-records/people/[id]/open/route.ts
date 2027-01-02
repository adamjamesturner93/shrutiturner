import { z } from "zod";
import { apiOk, handleApiRoute, parseBody } from "@/lib/api/route";
import { openPrivateRecord, requireRecordsKeeper } from "@/lib/privacy/private-records";

const schema = z.object({
  purpose: z.enum(["claim", "complaint", "request"], { error: "Choose why you're opening it." }),
  note: z.string().trim().min(5, "Add a few words about why you're opening it.").max(300),
});

export const POST = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const keeperId = await requireRecordsKeeper(sessionUser?.id);
    const { id } = await (context as { params: Promise<{ id: string }> }).params;
    const access = await parseBody(request, schema);
    return apiOk(await openPrivateRecord(keeperId, id, access), {
      headers: { "Cache-Control": "private, no-store" },
    });
  },
  { auth: "owner_admin" }
);
