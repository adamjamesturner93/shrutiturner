import { Suspense } from "react";
import { auth } from "@/lib/auth";
import { getHealthProfile } from "@/lib/health/health-service";
import { canChooseStatistics, getChoice } from "@/lib/privacy/choices";
import { HealthProfilePage } from "@/views/dashboard/health-profile";
import DashboardHealthLoading from "./loading";

export default function Page() {
  return (
    <Suspense fallback={<DashboardHealthLoading />}>
      <DashboardHealthContent />
    </Suspense>
  );
}

async function DashboardHealthContent() {
  const session = await auth();
  const userId = session?.user?.id;
  const initialProfile = userId ? await getHealthProfile(userId) : undefined;
  const statistics =
    userId && canChooseStatistics() ? { agreed: await getChoice(userId, "statistics") } : undefined;

  return <HealthProfilePage initialProfile={initialProfile} statistics={statistics} />;
}
