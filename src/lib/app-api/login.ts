import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { AuthChallengePurpose, type UserRole } from "@prisma/client";
import { ApiError } from "@/lib/api/route";
import { deleteOldAppLimits, enforceAppLimit } from "@/lib/app-api/limits";
import { createAppSession } from "@/lib/app-api/sessions";
import { issueAuthChallenge, verifyAuthChallenge } from "@/lib/auth-challenge";
import { sendAuthCodeEmail } from "@/lib/auth-code";
import { recordFailedLoginAttempt } from "@/lib/auth-security";
import { isStaffAdminRole } from "@/lib/authz/roles";
import { db } from "@/lib/db";
import { env, getAdminEmailAllowlist } from "@/lib/env";
import { recordUserLifecycleEvent } from "@/lib/user-lifecycle";

type LoginUser = { id: string; email: string; role: UserRole; emailVerified: Date | null };

async function findLoginUser(email: string): Promise<LoginUser | null> {
  return db.user.findFirst({
    where: { email, deletedAt: null },
    select: { id: true, email: true, role: true, emailVerified: true },
  });
}

/** The fixed code for app store reviewers. Undefined for everyone else, and always for staff. */
function getReviewCode(user: LoginUser) {
  const code = env.APP_REVIEW_CODE;
  if (!code || user.email !== env.APP_REVIEW_EMAIL?.toLowerCase()) return undefined;
  if (isStaffAdminRole(user.role) || getAdminEmailAllowlist().includes(user.email))
    return undefined;
  if (!/^\d{6}$/.test(code)) {
    console.error("[app][login] APP_REVIEW_CODE must be six digits, so the review login is off.");
    return undefined;
  }
  return code;
}

function isSameCode(a: string, b: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** Sends a login code if there is an account. Run after the response, which never says. */
export async function sendAppLoginCode(email: string, ip: string) {
  try {
    await deleteOldAppLimits();
    const user = await findLoginUser(email);
    if (!user || getReviewCode(user)) return;
    const issued = await issueAuthChallenge({
      email,
      userId: user.id,
      purpose: AuthChallengePurpose.login,
      ip,
    });
    // A code sent moments ago from the website also works in the app.
    if (issued.ok)
      await sendAuthCodeEmail(email, issued.code, issued.expiryMinutes, { appLogin: true });
  } catch (error) {
    console.error("[app][login] failed to send a code", error);
  }
}

export async function logInToApp(input: {
  email: string;
  code: string;
  platform: string;
  deviceName?: string;
  appVersion: string;
  ip: string;
}) {
  const { email, code, ip } = input;
  await enforceAppLimit("app_login_attempt", email, ip);

  const user = await findLoginUser(email);
  const reviewCode = user && getReviewCode(user);
  const accepted = reviewCode
    ? isSameCode(code, reviewCode)
    : (await verifyAuthChallenge({ email, code, purposes: [AuthChallengePurpose.login], ip })).ok;

  const session = user && accepted ? await createAppSession({ ...input, userId: user.id }) : null;
  if (!session) {
    void recordFailedLoginAttempt({ email, ip, reason: "app_login_refused" });
    throw new ApiError(400, "INVALID_CODE", "That code is not valid. Request a new one.");
  }

  if (!user.emailVerified && !reviewCode)
    await db.user.update({ where: { id: user.id }, data: { emailVerified: new Date() } });
  await recordUserLifecycleEvent({
    eventType: "user_logged_in",
    userId: user.id,
    actorUserId: user.id,
    payload: { provider: "mobile_app" },
  }).catch((error) => console.error("[app][login] failed to record the login", error));

  return { ...session, userId: user.id };
}
