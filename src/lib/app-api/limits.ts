import "server-only";

import { AuthChallengePurpose, type Prisma } from "@prisma/client";
import { tooManyRequests } from "@/lib/api/route";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

const WINDOW_MS = 15 * 60 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;

const LIMITS = {
  app_code_request: { email: 5, ip: 20 },
  app_login_attempt: { email: 10, ip: 30 },
} as const;
type Action = keyof typeof LIMITS;

const madeBy = (action: Action): Prisma.AuthChallengeWhereInput => ({
  metadataJson: { path: ["source"], equals: action },
});

/**
 * Counts app login activity in the database, so the limits hold across every server. Each count is
 * an already-used AuthChallenge row, which can never be redeemed. Rows are written for every email,
 * with or without an account, so neither the limits nor the wait reveal who has one.
 */
export async function enforceAppLimit(action: Action, email: string, requestIp: string) {
  const ip = requestIp || "unknown";
  const now = new Date();

  const retryAfterMs = await db.$transaction(async (tx) => {
    // Always the address first, then the email, so two requests cannot block each other.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${action}:ip:${ip}`}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${action}:email:${email}`}))`;

    const recent = (who: Prisma.AuthChallengeWhereInput, take: number) =>
      tx.authChallenge.findMany({
        where: {
          ...who,
          ...madeBy(action),
          consumedAt: { gt: new Date(now.getTime() - WINDOW_MS) },
        },
        orderBy: { sentAt: "desc" },
        take,
        select: { sentAt: true },
      });
    const { email: emailLimit, ip: ipLimit } = LIMITS[action];
    const byEmail = await recent({ email }, emailLimit);
    const byIp = await recent({ sentIp: ip }, ipLimit);

    const until = (row: { sentAt: Date } | undefined, ms: number) =>
      row ? row.sentAt.getTime() + ms - now.getTime() : 0;
    const wait = Math.max(
      until(byEmail[emailLimit - 1], WINDOW_MS),
      until(byIp[ipLimit - 1], WINDOW_MS),
      action === "app_code_request"
        ? until(byEmail[0], env.AUTH_OTP_RESEND_COOLDOWN_SECONDS * 1000)
        : 0
    );
    if (wait > 0) return wait;

    await tx.authChallenge.create({
      data: {
        email,
        purpose: AuthChallengePurpose.login,
        codeHash: "",
        maxAttempts: 0,
        sentAt: now,
        sentIp: ip,
        expiresAt: now,
        consumedAt: now,
        metadataJson: { source: action },
      },
    });
    return 0;
  });

  if (retryAfterMs)
    throw tooManyRequests("Please wait before trying again.", {
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    });
}

/** The counts hold an email and an IP address, so they are only kept for a day. */
export async function deleteOldAppLimits() {
  await db.authChallenge.deleteMany({
    where: {
      consumedAt: { lt: new Date(Date.now() - KEEP_MS) },
      OR: [madeBy("app_code_request"), madeBy("app_login_attempt")],
    },
  });
}
