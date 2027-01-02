import { apiOk, handleApiRoute } from "@/lib/api/route";
import { listLegalHolds } from "@/lib/privacy/holds";
import { listUncertainPeople, requireRecordsKeeper } from "@/lib/privacy/private-records";

export const GET = handleApiRoute(
  async ({ sessionUser }) => {
    await requireRecordsKeeper(sessionUser?.id);
    const [holds, uncertain] = await Promise.all([listLegalHolds(), listUncertainPeople()]);
    return apiOk({ holds, uncertain });
  },
  { auth: "owner_admin" }
);
