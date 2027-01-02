import "server-only";

import { del, list, put } from "@vercel/blob";
import { env } from "@/lib/env";
import { RETENTION } from "@/lib/privacy/periods";

const FOLDER = "deleted-accounts/";

/** Why an account went. It decides whether their newsletter subscription carries on. */
export type DeletionReason = "request" | "inactivity";

type Listed = { accountId: string; reason: DeletionReason };

const toPath = ({ accountId, reason }: Listed) => `${FOLDER}${accountId}.${reason}.json`;

/**
 * Notes that an account was deleted, by ID only, outside the database. After a restore from a
 * backup, `pnpm run privacy:repeat-deletions` uses the list to delete those accounts again.
 */
export async function addToDeletionList(entry: Listed, now = new Date()) {
  if (!env.DELETION_LIST_TOKEN) {
    // While the rules are off this is a bonus. Once they're on, nothing is deleted without it.
    if (env.DELETION_RULES === "on") throw new Error("DELETION_LIST_NOT_CONFIGURED");
    return;
  }
  await put(toPath(entry), JSON.stringify({ ...entry, deletedAt: now.toISOString() }), {
    access: "private",
    token: env.DELETION_LIST_TOKEN,
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
}

export async function removeFromDeletionList(entry: Listed) {
  if (!env.DELETION_LIST_TOKEN) return;
  await del(toPath(entry), { token: env.DELETION_LIST_TOKEN });
}

export async function readDeletionList() {
  if (!env.DELETION_LIST_TOKEN) throw new Error("DELETION_LIST_NOT_CONFIGURED");
  const found: Array<Listed & { uploadedAt: Date }> = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: FOLDER, token: env.DELETION_LIST_TOKEN, cursor });
    for (const { pathname, uploadedAt } of page.blobs) {
      const [accountId, reason] = pathname.slice(FOLDER.length).split(".");
      found.push({
        accountId,
        reason: reason === "inactivity" ? "inactivity" : "request",
        uploadedAt,
      });
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return found;
}

/** By then no backup still holds the account. */
export async function pruneDeletionList(now = new Date()) {
  const cutoff = now.getTime() - RETENTION.deletionListDays * 24 * 60 * 60 * 1000;
  const old = (await readDeletionList()).filter(({ uploadedAt }) => uploadedAt.getTime() < cutoff);
  for (const entry of old) await removeFromDeletionList(entry);
}
