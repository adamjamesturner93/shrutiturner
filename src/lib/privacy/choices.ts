import "server-only";

import type { Prisma } from "@prisma/client";
import { STATISTICS_CONSENT } from "@/data/consent-statements";
import { badRequest } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

type Client = Prisma.TransactionClient | typeof db;

/** Each purpose is asked about by itself. Saying no never affects a booking or coaching. */
export type ChoicePurpose = "statistics";

/** Everyone whose newest answer is yes, by the given time. */
export async function findAgreed(purpose: ChoicePurpose, by: Date, client: Client = db) {
  const choices = await client.consentChoice.findMany({
    where: { purpose, createdAt: { lte: by } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { userId: true, agreed: true },
  });
  const latest = new Map(choices.map(({ userId, agreed }) => [userId, agreed]));
  return new Set([...latest].filter(([, agreed]) => agreed).map(([userId]) => userId));
}

export async function getChoice(userId: string, purpose: ChoicePurpose, client: Client = db) {
  const choice = await client.consentChoice.findFirst({
    where: { userId, purpose },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { agreed: true },
  });
  return choice?.agreed ?? false;
}

/** Nobody is asked until the totals are being counted. */
export const canChooseStatistics = () => env.ANONYMOUS_TOTALS === "on";

export async function setStatisticsChoice(userId: string, agreed: boolean) {
  // Saying no always works, even once nobody new is being asked.
  if (agreed && !canChooseStatistics())
    throw badRequest("We aren't asking for this at the moment.");
  await db.consentChoice.create({
    data: { userId, purpose: "statistics", agreed, statement: STATISTICS_CONSENT },
  });
}

/** For someone who no longer wants their health information used at all. */
export async function stopCounting(client: Client, userId: string) {
  if (await getChoice(userId, "statistics", client))
    await client.consentChoice.create({
      data: { userId, purpose: "statistics", agreed: false, statement: STATISTICS_CONSENT },
    });
}
