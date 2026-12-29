import { RetreatRegistrationAccess } from "@/views/dashboard/retreat-registration-access";
import { Suspense } from "react";
import RegistrationLoading from "./loading";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getHealthProfile } from "@/lib/health/health-service";
import { getOwnRetreatRegistration } from "@/lib/retreats/registration-service";
import { RetreatRegistration } from "@/views/dashboard/retreat-registration";

type RegistrationPageProps = {
  params: Promise<{ attendeeId: string }>;
  searchParams?: Promise<{ claim?: string | string[] }>;
};

export default function Page({ params, searchParams }: RegistrationPageProps) {
  return (
    <Suspense fallback={<RegistrationLoading />}>
      <RegistrationContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function RegistrationContent({ params, searchParams }: RegistrationPageProps) {
  await connection();
  const { attendeeId } = await params;
  const value = (await searchParams)?.claim;
  const claim = typeof value === "string" && /^[a-f0-9]{32}$/.test(value) ? value : undefined;
  const session = await auth();
  if (!session?.user?.id)
    redirect(
      `/login?redirect=${encodeURIComponent(`/dashboard/retreats/registration/${attendeeId}${claim ? `?claim=${claim}` : ""}`)}`
    );
  const data = await getOwnRetreatRegistration(session.user.id, attendeeId, claim).catch(
    (error) => {
      if (error instanceof Error && error.message === "NOT_FOUND") return null;
      throw error;
    }
  );
  if (!data) return <RetreatRegistrationAccess attendeeId={attendeeId} claim={claim} />;
  return (
    <RetreatRegistration
      initialData={data}
      claim={claim}
      healthProfile={await getHealthProfile(session.user.id)}
    />
  );
}
