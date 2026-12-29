// Stripe closes an unpaid checkout after at least 30 minutes. The extra minute keeps our request
// above that limit, and the place stays held a little longer so a payment made in the last moments
// can still reach us.
const CHECKOUT_MS = 31 * 60 * 1000;
export const RETREAT_PAYMENT_WINDOW_MS = CHECKOUT_MS + 4 * 60 * 1000;
export const retreatCheckoutExpiry = (now = Date.now()) => Math.floor((now + CHECKOUT_MS) / 1000);
/** Deposits stop here, so no deposit checkout is still open when the deadline passes. */
export const lastDepositCheckout = (deadline: Date) => new Date(deadline.getTime() - CHECKOUT_MS);

// Stripe refuses a page that closes in under 30 minutes. Allow for the time our request takes.
const SHORTEST_CHECKOUT_MS = 30 * 60 * 1000 + 15 * 1000;
/** When a deposit page closes: never after the deadline. Null when too little time is left. */
export function depositCheckoutExpiry(deadline: Date, now: Date) {
  const remaining = deadline.getTime() - now.getTime();
  if (remaining < SHORTEST_CHECKOUT_MS) return null;
  return Math.floor((Date.now() + Math.min(CHECKOUT_MS, remaining)) / 1000);
}
