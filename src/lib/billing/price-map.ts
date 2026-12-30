export function assertPriceConfigured(priceId: string, key: string) {
  if (!priceId) {
    throw new Error(`MISSING_STRIPE_PRICE:${key}`);
  }
}
