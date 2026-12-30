"use client";
import { useEffect, useState } from "react";
import { LoadingRegion } from "@/components/loading-region";
import { Skeleton } from "@/components/ui/skeleton";

export function HubContentLoading({ label }: { label: string }) {
  return (
    <LoadingRegion label={label} className="w-full space-y-6 motion-reduce:**:animate-none">
      <div className="border-brand-dark/10 bg-background space-y-5 rounded-2xl border p-6">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
    </LoadingRegion>
  );
}

export function DelayedHubLoading({ label }: { label: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 200);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="min-h-80" data-content-pending>
      {visible && <HubContentLoading label={label} />}
    </div>
  );
}
