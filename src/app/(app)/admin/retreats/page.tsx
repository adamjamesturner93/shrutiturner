import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { Suspense } from "react";
import { AdminRetreats } from "@/views/admin/retreats";
import { getAdminRetreatSummaries } from "@/lib/retreats/service";
import AdminLoading from "../loading";

export default function Page() {
  return (
    <Suspense fallback={<AdminLoading />}>
      <AdminRetreatsContent />
    </Suspense>
  );
}

async function AdminRetreatsContent() {
  await connection();
  await requireAdmin();
  const initialData = await getAdminRetreatSummaries();
  return <AdminRetreats initialData={initialData} />;
}
