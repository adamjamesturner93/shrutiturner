/** How long a class credit granted as a referral reward stays on the ledger. */
export const CREDITS_EXPIRY_DAYS = 90;

export function assertPriceConfigured(priceId: string, key: string) {
  if (!priceId) {
    throw new Error(`MISSING_STRIPE_PRICE:${key}`);
  }
}
