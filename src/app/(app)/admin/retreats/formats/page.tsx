import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listRetreatFormats } from "@/lib/retreats/format-service";
import { AdminRetreatFormats } from "@/views/admin/retreat-formats";

export default async function Page() {
  await connection();
  await requireAdmin();
  return <AdminRetreatFormats initialData={await listRetreatFormats({ includeArchived: true })} />;
}
