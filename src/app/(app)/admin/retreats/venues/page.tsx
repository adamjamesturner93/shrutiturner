import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { AdminRetreatVenues } from "@/views/admin/retreat-venues";
import { getAdminRetreatVenues } from "@/lib/retreats/service";

export default async function Page() {
  await connection();
  await requireAdmin();
  return <AdminRetreatVenues initialData={await getAdminRetreatVenues()} />;
}
