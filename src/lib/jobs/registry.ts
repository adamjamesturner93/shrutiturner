import { ScheduledJobTriggerType } from "@prisma/client";
import { env } from "@/lib/env";
import { cleanupScheduledJobRuntimeData } from "@/lib/jobs/runtime-maintenance";
import { processTransactionalEmailRetries } from "@/lib/jobs/transactional-email";
import { processDueContentfulCampaigns } from "@/lib/newsletter/campaign-automation";
import { processEventEmails } from "@/lib/retreats/event-email-jobs";
import { maintainRetreatLiveSessions } from "@/lib/retreats/live-jobs";

type JobHandlerResult = Record<string, unknown>;

export type RegisteredJob = {
  jobName: string;
  triggerTypes: ScheduledJobTriggerType[];
  previewSafe: boolean;
  run: () => Promise<JobHandlerResult>;
};

const registry: RegisteredJob[] = [
  {
    jobName: "billing_metrics_refresh",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: true,
    run: async () => (await import("@/lib/billing/billing-service")).refreshPendingBillingMetrics(),
  },
  {
    jobName: "retreat_live_maintenance",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: false,
    run: () => maintainRetreatLiveSessions(),
  },
  {
    jobName: "event_emails",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: false,
    run: () => processEventEmails(),
  },
  {
    jobName: "participation_records",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: true,
    run: async () =>
      (await import("@/lib/privacy/participation")).captureParticipation({
        reportOnly: env.PARTICIPATION_RECORDS !== "on",
      }),
  },
  {
    jobName: "anonymous_totals",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: true,
    run: async () => (await import("@/lib/privacy/totals")).saveAnonymousTotals(),
  },
  {
    jobName: "deletion_rules",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    // The report is safe anywhere. Deleting and emailing people are not.
    previewSafe: env.DELETION_RULES !== "on",
    run: async () => (await import("@/lib/privacy/deletion-rules")).runDeletionRules(),
  },
  {
    jobName: "scheduled_job_runtime_cleanup",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: true,
    run: () => cleanupScheduledJobRuntimeData(),
  },
  {
    jobName: "scheduler_heartbeat",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: true,
    run: async () => ({
      ok: true,
      environment: env.VERCEL_ENV || env.NODE_ENV,
      at: new Date().toISOString(),
    }),
  },
  {
    jobName: "transactional_email_retry",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: true,
    run: () => processTransactionalEmailRetries(),
  },
  {
    jobName: "contentful_campaign_send",
    triggerTypes: [ScheduledJobTriggerType.cron, ScheduledJobTriggerType.manual],
    previewSafe: false,
    run: () => processDueContentfulCampaigns(),
  },
];

/** Run once a day, in this order. See the crons entry in vercel.json. */
export const DAILY_JOBS = [
  "retreat_live_maintenance",
  "event_emails",
  "transactional_email_retry",
  "billing_metrics_refresh",
  "participation_records",
  "anonymous_totals",
  "deletion_rules",
  "scheduled_job_runtime_cleanup",
];

export function listRegisteredJobs() {
  return registry.map((job) => ({
    jobName: job.jobName,
    triggerTypes: job.triggerTypes,
    previewSafe: job.previewSafe,
  }));
}

export function getRegisteredJob(jobName: string, triggerType: ScheduledJobTriggerType) {
  const job = registry.find((entry) => entry.jobName === jobName);
  if (!job || !job.triggerTypes.includes(triggerType)) {
    return null;
  }

  const isPreview = env.VERCEL_ENV === "preview";
  if (isPreview && !job.previewSafe) {
    return null;
  }

  return job;
}
