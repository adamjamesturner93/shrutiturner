import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { DashboardRetreatDetail } from "@/views/dashboard/retreats-portal";
import { auth } from "@/lib/auth";
import { getMyRetreatBookingDetail } from "@/lib/retreats/service";
import { getWorkshopLibrary } from "@/lib/retreats/workshop-replay";
import DashboardRetreatDetailLoading from "./loading";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DashboardRetreatDetailLoading />}>
      <DashboardRetreatContent params={params} />
    </Suspense>
  );
}

async function DashboardRetreatContent({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user?.id) notFound();
  const { id } = await params;
  const initialData = await getMyRetreatBookingDetail(session.user.id, id).catch((error) => {
    if (error instanceof Error && error.message === "NOT_FOUND") return null;
    throw error;
  });
  if (!initialData) notFound();
  // Null for every booking that isn't an active place on an educational workshop.
  const workshop =
    initialData.retreatType === "online"
      ? await getWorkshopLibrary(id, session.user.id).catch(() => null)
      : null;
  return <DashboardRetreatDetail initialData={initialData} workshop={workshop} />;
}
