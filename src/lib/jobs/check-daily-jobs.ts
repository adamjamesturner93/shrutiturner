import "server-only";

import EventNoticeEmail from "@/emails/event-notice";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { env, getPrivateRecordsEmail } from "@/lib/env";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";

const JOB = "deletion_rules";
const LATE_MS = 2 * 24 * 60 * 60 * 1000;

/** Shruti, and anyone else listed in JOB_ALERT_EMAILS. */
const getAlertEmails = () => [
  ...new Set([
    getPrivateRecordsEmail(),
    ...(env.JOB_ALERT_EMAILS || "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  ]),
];

/**
 * Emails someone if the data clean-up failed, or hasn't finished for 2 days. It runs by itself in
 * the evening, because a job that never started can't say so.
 */
export async function checkDataCleanUp(now = new Date()) {
  const newest = { orderBy: { startedAt: "desc" } } as const;
  const [last, good] = await Promise.all([
    db.scheduledJobRun.findFirst({
      where: { jobName: JOB, status: { in: ["succeeded", "failed"] } },
      ...newest,
    }),
    db.scheduledJobRun.findFirst({ where: { jobName: JOB, status: "succeeded" }, ...newest }),
  ]);
  // Just released: it hasn't had its first morning yet, but the other daily jobs are running.
  if (!last) {
    const since = new Date(now.getTime() - LATE_MS);
    const others = await db.scheduledJobRun.count({
      where: { triggerType: "cron", status: "succeeded", startedAt: { gte: since, lte: now } },
    });
    if (others) return { problem: null };
  }
  const late = !good || now.getTime() - good.startedAt.getTime() > LATE_MS;
  const problem = late ? "late" : last?.status === "failed" ? "failed" : null;
  if (!problem) return { problem };

  const content = {
    heading: "The website's data clean-up needs a look",
    paragraphs: [
      problem === "late"
        ? "It hasn't finished for at least 2 days, so information may be kept for longer than the privacy policy says."
        : "This morning's run had a problem. Most of it may have worked, and the rest is tried again tomorrow.",
      "If you get this email again tomorrow, please ask whoever looks after the website to check the daily job.",
    ],
    button: { label: "Open data clean-up", url: buildAbsoluteUrl("/admin/data-clean-up") },
  };
  const results = await Promise.allSettled(
    getAlertEmails().map((to) =>
      sendPostmarkReactEmail({
        to,
        subject: content.heading,
        react: EventNoticeEmail(content),
        textBody: [
          content.heading,
          ...content.paragraphs,
          `${content.button.label}: ${content.button.url}`,
        ].join("\n\n"),
        tag: "data-clean-up-alert",
      })
    )
  );
  for (const result of results)
    if (result.status === "rejected")
      console.error("[privacy] the clean-up alert couldn't be sent", result.reason);
  return { problem };
}
