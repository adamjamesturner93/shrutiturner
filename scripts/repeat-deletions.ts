/**
 * After restoring the database from a backup, deletes again every account that had been deleted
 * since that backup. Run it before the website reopens. See docs/maintenance-mode.md.
 *
 *   pnpm run privacy:repeat-deletions            lists how many would be deleted
 *   pnpm run privacy:repeat-deletions --confirm  deletes them
 */
import { db } from "@/lib/db";
import { repeatDeletions } from "@/lib/privacy/repeat-deletions";

async function main() {
  const host = new URL(process.env.DATABASE_URL || "").hostname;
  const result = await repeatDeletions({ confirm: process.argv.includes("--confirm") });
  console.log(`Database: ${host}`);
  console.log(`On the list: ${result.listed}. To delete again: ${result.found}.`);
  if (result.confirmed)
    console.log(`Deleted: ${result.deleted}. Need attention: ${result.problems.length}.`);
  for (const { accountId, reason } of result.problems) console.log(`- ${accountId}: ${reason}`);
  if (result.problems.length) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
