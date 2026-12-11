import { Suspense } from "react";
import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import { getBillingHistory } from "@/lib/billing/history-service";
import { cancelMembership, getMembershipState } from "@/lib/membership/membership-service";
import DashboardMembershipLoading from "./loading";

async function cancelClassMembership() {
  "use server";
  const { user } = await requireAuth();
  await cancelMembership(user.id);
  revalidatePath("/dashboard/membership");
}

async function ClassAccountHistory() {
  const { user } = await requireAuth();
  const [{ membership, credits }, history] = await Promise.all([
    getMembershipState(user.id),
    getBillingHistory(user.id, 100),
  ]);
  return (
    <main className="space-y-6 p-6">
      <h1 className="text-3xl">Class account history</h1>
      <p>Recurring online classes have ended.</p>
      {membership && (
        <section>
          <h2 className="text-xl">{membership.label}</h2>
          <p>
            {membership.status.replaceAll("_", " ")}
            {membership.cancelAtPeriodEnd ? " · Cancellation scheduled" : ""}
          </p>
          {!membership.cancelAtPeriodEnd &&
            ["active", "past_due", "paused"].includes(membership.status) && (
              <details>
                <summary>Cancel class membership</summary>
                <form action={cancelClassMembership}>
                  <button className="underline" type="submit">
                    Confirm membership cancellation
                  </button>
                </form>
              </details>
            )}
        </section>
      )}
      <p>Class credit ledger balance: {credits.balance}</p>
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
