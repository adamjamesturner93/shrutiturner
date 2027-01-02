import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { checkDataCleanUp } from "@/lib/jobs/check-daily-jobs";

/** Vercel Cron calls this in the evening with `CRON_SECRET`, in production only. */
export async function GET(request: Request) {
  if (!env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await checkDataCleanUp());
}
