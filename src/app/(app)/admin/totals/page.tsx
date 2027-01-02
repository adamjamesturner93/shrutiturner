import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { isOwnerAdminRole } from "@/lib/authz/roles";
import { getTotals } from "@/lib/privacy/totals";
import { AdminTotals } from "@/views/admin/totals";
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
  return <AdminTotals totals={await getTotals()} />;
}
