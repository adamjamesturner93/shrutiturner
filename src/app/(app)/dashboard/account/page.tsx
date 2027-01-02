import { canWithdrawHealthConsent } from "@/lib/privacy/withdraw-consent";
import { Suspense } from "react";
import { getAccount } from "@/lib/account/account-service";
import { requireAuth } from "@/lib/auth";
import { AccountPage } from "@/views/account";
import DashboardAccountLoading from "./loading";

export default function Page() {
  return (
    <Suspense fallback={<DashboardAccountLoading />}>
      <DashboardAccountContent />
    </Suspense>
  );
}

async function DashboardAccountContent() {
  const session = await requireAuth();
  const userId = session.user.id;

  const account = await getAccount(userId);

  return <AccountPage canWithdrawHealth={canWithdrawHealthConsent()} initialAccount={account} />;
}
