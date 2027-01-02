import "server-only";

import { badRequest, notFound } from "@/lib/api/errors";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { db } from "@/lib/db";
import { addMonths } from "@/lib/privacy/activity";
import {
  DELETION_RULES,
  type DeletionRule,
  findInactiveUsers,
  type InactiveUser,
} from "@/lib/privacy/deletion-rules";
import { areDeletionRulesOn } from "@/lib/privacy/erase";
import { RETENTION } from "@/lib/privacy/periods";

const JOB = "deletion_rules";
const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_LIMIT = 50;

const RULE_TEXT: Record<DeletionRule, { name: string; when: string }> = {
  warnings: {
    name: "Warning emails",
    when: `${RETENTION.firstWarningDays} and ${RETENTION.finalWarningDays} days before an inactive account is deleted`,
  },
  accounts: {
    name: "Inactive accounts",
    when: `${RETENTION.accountMonths} months after they were last active`,
  },
  health: {
    name: "Health information",
    when: `${RETENTION.healthMonths} months after they were last active`,
  },
  oldDeletedAccounts: {
    name: "Health and accepted terms from accounts deleted earlier",
    when: `${RETENTION.deletedAccountMonths} months after the account was deleted`,
  },
  eventDetails: {
    name: "Diet, access, phone and emergency contacts on bookings",
    when: `${RETENTION.eventPracticalMonths} months after the event`,
  },
  participation: {
    name: "Private records",
    when: `${RETENTION.participationYears} years after their last activity ended`,
  },
  payments: {
    name: "Names and Stripe references on payments",
    when: `${RETENTION.paymentYears} years after the payment or their last activity`,
  },
  declinedEnquiries: {
    name: "Answers and notes on declined coaching enquiries",
    when: `${RETENTION.declinedEnquiryMonths} months after the last change`,
  },
  contactMessages: {
    name: "Contact form messages",
    when: `${RETENTION.contactMonths} months after their last message`,
  },
  emailRecords: {
    name: "Copies of emails sent",
    when: `${RETENTION.emailRecordMonths} months after sending`,
  },
  dataDownloads: {
    name: "Stored copies of data downloads",
    when: `${RETENTION.dataDownloadDays} days after they were made`,
  },
  workshopQuestions: {
    name: "Workshop questions and answers",
    when: `${RETENTION.workshopQuestionMonths} months after the event`,
  },
  formerSubscribers: {
    name: "Names of people who left the newsletter",
    when: "The day after they unsubscribe",
  },
};

const nameOf = (user: { firstName: string | null; lastName?: string | null; email: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;

const toInactive = (user: InactiveUser) => ({
  id: user.id,
  name: nameOf(user),
  lastActive: user.activeUntil,
  healthDueOn: addMonths(user.activeUntil, RETENTION.healthMonths),
  accountDueOn: addMonths(user.activeUntil, RETENTION.accountMonths),
});

/** Everything Shruti and Adam need to check the rules before, and after, turning them on. */
export async function getDeletionReport(now = new Date()) {
  const [lastRun, lastGood, log, notices, tasks, inactive, warnedIds] = await Promise.all([
    db.scheduledJobRun.findFirst({
      where: { jobName: JOB, status: { in: ["succeeded", "failed"] } },
      orderBy: { startedAt: "desc" },
    }),
    db.scheduledJobRun.findFirst({
      where: { jobName: JOB, status: "succeeded" },
      orderBy: { startedAt: "desc" },
    }),
    db.deletionLog.groupBy({
      by: ["rule"],
      where: { createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
      _sum: { count: true },
    }),
    db.inactivityNotice.findMany({
      where: { problem: { not: null } },
      select: {
        userId: true,
        problem: true,
        user: { select: { firstName: true, lastName: true, email: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    db.outsideDeletionTask.findMany({ where: { doneAt: null }, orderBy: { createdAt: "asc" } }),
    findInactiveUsers(now),
    db.inactivityNotice.findMany({
      where: { deleteOn: { not: null } },
      select: { userId: true, deleteOn: true },
    }),
  ]);
  const counters = lastGood?.countersJson as { due?: Partial<Record<DeletionRule, number>> } | null;
  const deleted = new Map(log.map(({ rule, _sum }) => [rule, _sum.count || 0]));
  const deleteOn = new Map(warnedIds.map((notice) => [notice.userId, notice.deleteOn]));
  const deletedFor = (rule: DeletionRule) =>
    deleted.get(rule === "accounts" ? "account_inactivity" : rule) || 0;

  return {
    on: areDeletionRulesOn(),
    lastRun: lastRun && { at: lastRun.startedAt, failed: lastRun.status === "failed" },
    checkedAt: lastGood?.startedAt || null,
    rules: DELETION_RULES.map((rule) => ({
      rule,
      ...RULE_TEXT[rule],
      due: counters?.due?.[rule] ?? null,
      deleted: rule === "warnings" ? null : deletedFor(rule),
    })),
    problems: notices.map(({ userId, problem, user }) => ({
      userId,
      name: nameOf(user),
      email: user.email,
      bounced: problem === "bounced",
    })),
    tasks: tasks.map(({ id, service, instruction, name, email, createdAt }) => ({
      id,
      service,
      instruction,
      name,
      email,
      createdAt,
    })),
    inactive: inactive.slice(0, LIST_LIMIT).map((user) => ({
      ...toInactive(user),
      warnedFor: deleteOn.get(user.id) || null,
    })),
    inactiveTotal: inactive.length,
  };
}

/** The name and address are only for doing the task, so they go once it's done. */
export async function finishOutsideTask(actorUserId: string, id: string, now = new Date()) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.outsideDeletionTask.updateMany({
      where: { id, doneAt: null },
      data: { doneAt: now, doneByUserId: actorUserId, name: null, email: null },
    });
    if (!count) throw notFound("That task is already done.");
    await createAdminActionLog(
      {
        actorUserId,
        actionType: "outside_deletion_done",
        targetType: "outside_deletion_task",
        targetId: id,
      },
      tx
    );
  });
}

/** Starts the warnings again for someone whose email didn't arrive. */
export async function restartWarnings(actorUserId: string, userId: string) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.inactivityNotice.deleteMany({
      where: { userId, problem: { not: null } },
    });
    if (!count) throw badRequest("This has already been dealt with.");
    await createAdminActionLog(
      {
        actorUserId,
        actionType: "inactivity_warnings_restarted",
        targetType: "user",
        targetId: userId,
      },
      tx
    );
  });
}
