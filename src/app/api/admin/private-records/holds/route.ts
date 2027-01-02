import { z } from "zod";
import { apiCreated, handleApiRoute, parseBody } from "@/lib/api/route";
import { addLegalHold } from "@/lib/privacy/holds";
import { requireRecordsKeeper } from "@/lib/privacy/private-records";

const schema = z.object({
  personId: z.string().min(1).optional(),
  email: z.email("Enter a full email address.").optional(),
  name: z.string().trim().max(200).optional(),
  reason: z.string().trim().min(5, "Add a few words about why the hold is needed.").max(1000),
  tellPerson: z.boolean(),
  reviewOn: z.iso.date("Choose a review date."),
  confirmUnknown: z.boolean().optional(),
});

export const POST = handleApiRoute(
  async ({ request, sessionUser }) => {
    const keeperId = await requireRecordsKeeper(sessionUser?.id);
    return apiCreated(await addLegalHold(keeperId, await parseBody(request, schema)));
  },
  { auth: "owner_admin" }
);
