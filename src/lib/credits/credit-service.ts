import { db } from "@/lib/db";

/** Class credits are no longer sold or spent; this reads what past members still have on record. */
export async function getCreditBalance(userId: string) {
  const aggregate = await db.creditLedgerEntry.aggregate({
    where: { userId },
    _sum: { amount: true },
  });
  return aggregate._sum.amount || 0;
}
