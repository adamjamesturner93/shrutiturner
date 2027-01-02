import "server-only";

import { db } from "@/lib/db";
import { isMaintenanceOn } from "@/lib/maintenance.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REMEMBERED = 5000;
/** Saves asking the database again for people this server has already updated today. */
const remembered = new Map<string, number>();

/** Records that someone logged in or used the site. Writes at most once a day per person. */
export async function recordLastActive(userId: string, now = new Date()) {
  // The database may be in the middle of being restored.
  if (isMaintenanceOn(process.env)) return;
  const last = remembered.get(userId);
  if (last && now.getTime() - last < DAY_MS) return;
  try {
    await db.user.updateMany({
      where: {
        id: userId,
        deletedAt: null,
        lastActiveAt: { lt: new Date(now.getTime() - DAY_MS) },
      },
      data: { lastActiveAt: now },
    });
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(userId, now.getTime());
  } catch (error) {
    // Never stop someone using the site because this couldn't be saved. It's tried again next time.
    console.error("[privacy] could not record last activity", error);
  }
}
