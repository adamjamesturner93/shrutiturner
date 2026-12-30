import { Suspense } from "react";
import { requireAuth } from "@/lib/auth";
import { getBillingHistory } from "@/lib/billing/history-service";
import { getCreditBalance } from "@/lib/credits/credit-service";
import { db } from "@/lib/db";
import DashboardMembershipLoading from "./loading";

async function ClassAccountHistory() {
  const { user } = await requireAuth();
  const [membership, creditBalance, history] = await Promise.all([
    db.membershipSubscription.findFirst({
      where: { userId: user.id, plan: { not: "instructor" } },
      orderBy: { createdAt: "desc" },
      select: { status: true, cancelAtPeriodEnd: true },
    }),
    getCreditBalance(user.id),
    getBillingHistory(user.id, 100),
  ]);
  return (
    <main className="space-y-6 p-6">
      <h1 className="text-3xl">Class account history</h1>
      <p>Recurring online classes have ended.</p>
      {membership && (
        <section>
          <h2 className="text-xl">Move Well Membership</h2>
          <p>
            {membership.status.replaceAll("_", " ")}
            {membership.cancelAtPeriodEnd ? " · Cancellation scheduled" : ""}
          </p>
        </section>
      )}
      <p>Class credit ledger balance: {creditBalance}</p>
      <section>
        <h2 className="text-xl">Billing history</h2>
        {history.length === 0 && <p>No billing records.</p>}
        <ul>
          {history.map((item) => (
            <li key={item.id}>
              {new Date(item.createdAt).toLocaleDateString("en-GB")} · {item.description} ·{" "}
              {item.status}
              {item.invoiceUrl && (
                <>
                  {" "}
                  ·{" "}
                  <a className="underline" href={item.invoiceUrl}>
                    View invoice
                  </a>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<DashboardMembershipLoading />}>
      <ClassAccountHistory />
    </Suspense>
  );
}
