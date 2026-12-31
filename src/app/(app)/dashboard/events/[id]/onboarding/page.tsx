import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { auth } from "@/lib/auth";
import { findOwnRegistrationId } from "@/lib/retreats/registration-service";
import { DashboardLayout } from "@/components/dashboard-layout";
import { EventOnboarding } from "@/views/dashboard/event-onboarding";
async function Content({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const session = await auth();
  const registrationId = session?.user?.id
    ? await findOwnRegistrationId(session.user.id, id)
    : null;
  if (registrationId) redirect(`/dashboard/retreats/registration/${registrationId}#health-check`);
  return (
    <Suspense fallback={<p>Loading onboarding…</p>}>
      <DashboardLayout handlesLegalAgreements title="Event onboarding">
        <div className="mx-auto max-w-3xl space-y-6 p-6">
          <h1 className="text-3xl">Your event health confirmation</h1>
          <EventOnboarding id={id} />
        </div>
      </DashboardLayout>
    </Suspense>
  );
}

export default function Page(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
