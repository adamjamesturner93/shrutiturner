"use client";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { safeVercelUrl } from "@/lib/analytics/vercel";

function withSafeUrl<T extends { url: string }>(event: T): T | null {
  const url = safeVercelUrl(event.url);
  return url ? { ...event, url } : null;
}
export function VercelMeasurement() {
  return (
    <>
      <Analytics beforeSend={withSafeUrl} />
      <SpeedInsights beforeSend={withSafeUrl} />
    </>
  );
}
