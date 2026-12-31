import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { AdminRetreatCreate } from "@/views/admin/retreat-create";
import { listRetreatExperiences } from "@/lib/retreats/experience-service";
import { getVerifiedRoomSize } from "@/lib/admin/platform-settings-service";
import { listRetreatFormats } from "@/lib/retreats/format-service";
import { getAdminRetreatVenues } from "@/lib/retreats/service";

export default async function Page() {
  await connection();
  await requireAdmin();
  const [formats, experiences, venues, verifiedRoomSize] = await Promise.all([
    listRetreatFormats(),
    listRetreatExperiences(),
    getAdminRetreatVenues(),
    getVerifiedRoomSize(),
  ]);
  return (
    <AdminRetreatCreate
      formats={formats}
      experiences={experiences}
      venues={venues}
      verifiedRoomSize={verifiedRoomSize}
    />
  );
}
