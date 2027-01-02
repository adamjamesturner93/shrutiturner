import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { isOwnerAdminRole } from "@/lib/authz/roles";
import { getDeletionReport } from "@/lib/privacy/deletion-report";
import { countPeopleToTell } from "@/lib/privacy/policy-email";
import { AdminDataCleanUp } from "@/views/admin/data-clean-up";
import AdminLoading from "../loading";

export default function Page() {
  return (
    <Suspense fallback={<AdminLoading />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const session = await requireAdmin();
  if (!isOwnerAdminRole(session.user.role)) redirect("/admin");
  const [report, policyEmailsLeft] = await Promise.all([getDeletionReport(), countPeopleToTell()]);
  return <AdminDataCleanUp report={report} policyEmailsLeft={policyEmailsLeft} />;
}
