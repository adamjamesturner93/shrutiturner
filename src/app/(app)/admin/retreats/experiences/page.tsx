import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listRetreatExperiences } from "@/lib/retreats/experience-service";
import { AdminRetreatExperiences } from "@/views/admin/retreat-experiences";

export default async function Page() {
  await connection();
  await requireAdmin();
  return <AdminRetreatExperiences experiences={await listRetreatExperiences()} />;
}
