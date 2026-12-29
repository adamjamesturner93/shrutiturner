import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { unauthorized } from "@/lib/api/route";
import { db } from "@/lib/db";

const DAY_MS = 24 * 60 * 60 * 1000;
const LIFETIME_MS = 90 * DAY_MS;
const MAX_PER_USER = 5;

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Returns the token once. Only its hash is stored. Returns null if the account has gone. */
export async function createAppSession(input: {
  userId: string;
  platform: string;
  deviceName?: string;
  appVersion: string;
}) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LIFETIME_MS);
  const { userId } = input;

  return db.$transaction(async (tx) => {
    // Two logins at once must not both think there is room for one more.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`app-sessions:${userId}`}))`;
    if (!(await tx.user.findFirst({ where: { id: userId, deletedAt: null } }))) return null;
    await tx.appSession.deleteMany({
      where: { userId, OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: now } }] },
    });
    const oldest = await tx.appSession.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      skip: MAX_PER_USER - 1,
      select: { id: true },
    });
    await tx.appSession.deleteMany({ where: { id: { in: oldest.map(({ id }) => id) } } });
    await tx.appSession.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        platform: input.platform,
        deviceName: input.deviceName || null,
        appVersion: input.appVersion,
        createdAt: now,
        lastUsedAt: now,
        expiresAt,
      },
    });
    return { token, expiresAt };
  });
}

/**
 * Checks an app login. It deliberately returns no role: an app token never gives staff access, and
 * nothing outside /api/app/v1 accepts one.
 */
export async function requireAppUser(request: Request) {
  const token = /^Bearer ([\w-]{43})$/i.exec(request.headers.get("authorization") || "")?.[1];
  if (!token) throw unauthorized();

  const session = await db.appSession.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      userId: true,
      lastUsedAt: true,
      expiresAt: true,
      revokedAt: true,
      user: { select: { deletedAt: true } },
    },
  });
  const now = new Date();
  if (!session || session.revokedAt || session.expiresAt <= now || session.user.deletedAt)
    throw unauthorized();

  if (now.getTime() - session.lastUsedAt.getTime() >= DAY_MS)
    await db.appSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { lastUsedAt: now, expiresAt: new Date(now.getTime() + LIFETIME_MS) },
    });

  return { id: session.userId, sessionId: session.id };
}

export async function revokeAppSession(id: string) {
  await db.appSession.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
