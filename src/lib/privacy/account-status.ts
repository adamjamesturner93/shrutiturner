import "server-only";

import { db } from "@/lib/db";

const CHECK_AGAIN_MS = 60_000;
const MAX_REMEMBERED = 5000;
const remembered = new Map<string, { deleted: boolean; checkedAt: number }>();

/**
 * True once an account has been deleted. Logins are kept in a cookie, so without this an open
 * browser would stay logged in. Asks the database at most once a minute per person.
 */
export async function isAccountDeleted(userId: string, now = Date.now()) {
  const known = remembered.get(userId);
  if (known && now - known.checkedAt < CHECK_AGAIN_MS) return known.deleted;
  try {
    const user = await db.user.findUnique({ where: { id: userId }, select: { deletedAt: true } });
    const deleted = Boolean(user?.deletedAt);
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(userId, { deleted, checkedAt: now });
    return deleted;
  } catch (error) {
    // A database problem shouldn't log everyone out.
    console.error("[privacy] could not check whether an account was deleted", error);
    return false;
  }
}

/** Makes this server check again straight away. */
export function forgetAccount(userId: string) {
  remembered.delete(userId);
}
