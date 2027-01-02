import "server-only";

import { db } from "@/lib/db";
import { readDeletionList } from "@/lib/privacy/deletion-list";
import { eraseAccount } from "@/lib/privacy/erase";

/** Deletes accounts that a restored backup brought back. Safe to run again. */
export async function repeatDeletions({ confirm = false }: { confirm?: boolean } = {}) {
  const listed = await readDeletionList();
  const back = await db.user.findMany({
    where: { id: { in: listed.map(({ accountId }) => accountId) }, deletedAt: null },
    select: { id: true },
  });
  const reasons = new Map(listed.map(({ accountId, reason }) => [accountId, reason]));
  const problems: Array<{ accountId: string; reason: string }> = [];
  let deleted = 0;
  if (confirm) {
    for (const { id } of back) {
      try {
        await eraseAccount(id, { reason: reasons.get(id) || "request", repeat: true });
        deleted += 1;
      } catch (error) {
        problems.push({ accountId: id, reason: error instanceof Error ? error.message : "Failed" });
      }
    }
  }
  return { listed: listed.length, found: back.length, confirmed: confirm, deleted, problems };
}
