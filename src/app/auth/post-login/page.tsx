import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isOwnerAdminRole } from "@/lib/authz/roles";
import { claimReferralCode } from "@/lib/referrals/referral-service";
import { sanitizeRedirectPath } from "@/lib/navigation/safe-redirect";
import { LoadingRegion } from "@/components/loading-region";
import { Skeleton } from "@/components/ui/skeleton";
import { firstSearchParam } from "@/lib/billing/checkout-flow";

interface PostLoginPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function PostLoginRedirect({ searchParams }: PostLoginPageProps) {
  await connection();
  const [session, params] = await Promise.all([auth(), searchParams]);

  if (!session?.user) {
    redirect("/login");
  }

  const role = session.user.role;
  const redirectParam = sanitizeRedirectPath(firstSearchParam(params.redirect));
  const onboarding = firstSearchParam(params.onboarding) === "1";
  const refCode = firstSearchParam(params.ref);
  const intent = firstSearchParam(params.intent);

  if (refCode) {
    await claimReferralCode(session.user.id, refCode).catch(() => null);
  }

  if (intent === "pricing-checkout") {
    redirect("/coaching");
  }

  if (redirectParam) {
    redirect(redirectParam);
  }

  if (isOwnerAdminRole(role)) {
    redirect("/admin");
  }

  redirect(onboarding ? "/dashboard?onboarding=true" : "/dashboard");
  return null;
}

export default function PostLoginPage({ searchParams }: PostLoginPageProps) {
  return (
    <Suspense fallback={<PostLoginLoading />}>
      <PostLoginRedirect searchParams={searchParams} />
    </Suspense>
  );
}

function PostLoginLoading() {
  return (
    <LoadingRegion label="Signing you in" className="min-h-screen">
      <div className="section-wash flex min-h-screen items-center justify-center px-4">
        <div className="bg-background w-full max-w-sm rounded-[1.75rem] border p-8 text-center shadow-xl">
          <Skeleton className="mx-auto h-14 w-14 rounded-full" />
          <h1 className="mt-6 text-2xl">Signing you in</h1>
          <p className="text-muted-foreground mt-2 text-sm">Preparing the right place for you…</p>
        </div>
      </div>
    </LoadingRegion>
  );
}
