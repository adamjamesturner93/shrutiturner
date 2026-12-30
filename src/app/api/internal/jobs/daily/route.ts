import { NextResponse } from "next/server";
import { ScheduledJobTriggerType } from "@prisma/client";
import { runScheduledJob } from "@/lib/admin/scheduled-job-service";
import { env } from "@/lib/env";
import { DAILY_JOBS, getRegisteredJob } from "@/lib/jobs/registry";

/** Runs the daily jobs. Vercel Cron calls this with GET and `CRON_SECRET`, in production only. */
export async function GET(request: Request) {
  if (!env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const jobs: Record<string, "succeeded" | "failed" | "unavailable"> = {};
  for (const jobName of DAILY_JOBS) {
    const job = getRegisteredJob(jobName, ScheduledJobTriggerType.cron);
    if (!job) {
      jobs[jobName] = "unavailable";
      continue;
    }
    try {
      await runScheduledJob({ jobName, triggerType: ScheduledJobTriggerType.cron, run: job.run });
      jobs[jobName] = "succeeded";
    } catch (error) {
      // One failing job must not stop the others.
      console.error(`Daily job ${jobName} failed`, error);
      jobs[jobName] = "failed";
    }
  }
  const ok = !Object.values(jobs).includes("failed");
  return NextResponse.json({ ok, jobs }, { status: ok ? 200 : 500 });
}
