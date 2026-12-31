import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const handler = vi.hoisted(() => ({ processRetreatCheckoutCompleted: vi.fn() }));
vi.mock("@/lib/retreats/service", async (original) => ({
  ...(await original<typeof import("@/lib/retreats/service")>()),
  ...handler,
}));
const { processStripeWebhookEvent, refreshPendingBillingMetrics } =
  await import("@/lib/billing/billing-service");

const prefix = `stripe-repeat-${randomUUID()}`;
let userId = "";

const checkout = () =>
  ({
    id: `${prefix}-${randomUUID()}`,
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test",
        object: "checkout.session",
        amount_total: 900,
        payment_status: "paid",
        metadata: { userId },
      },
    },
  }) as unknown as Stripe.Event;
const saved = (event: Stripe.Event) =>
  db.billingEvent.findUniqueOrThrow({ where: { providerEventId: event.id } });

beforeAll(async () => {
  userId = (await db.user.create({ data: { email: `${prefix}@example.test` } })).id;
});
beforeEach(() => {
  handler.processRetreatCheckoutCompleted.mockReset().mockResolvedValue(true);
});
afterAll(async () => {
  await db.billingEvent.deleteMany({ where: { providerEventId: { startsWith: prefix } } });
  await db.user.delete({ where: { id: userId } });
});

it("handles copies that arrive together only once", async () => {
  const event = checkout();
  handler.processRetreatCheckoutCompleted.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    return true;
  });
  const results = await Promise.allSettled([1, 2, 3].map(() => processStripeWebhookEvent(event)));
  expect(handler.processRetreatCheckoutCompleted).toHaveBeenCalledTimes(1);
  for (const result of results)
    if (result.status === "rejected") expect(result.reason.message).toBe("BILLING_EVENT_BUSY");
  expect(await processStripeWebhookEvent(event)).toEqual({ idempotent: true });
  expect(await saved(event)).toMatchObject({ status: "processed", processingToken: null });
});

it("retries a failed event, and copies of that retry still run once", async () => {
  const event = checkout();
  handler.processRetreatCheckoutCompleted.mockRejectedValueOnce(new Error("database down"));
  await expect(processStripeWebhookEvent(event)).rejects.toThrow("database down");
  expect(await saved(event)).toMatchObject({
    status: "failed",
    errorMessage: "database down",
    processingToken: null,
  });
  await Promise.allSettled([1, 2].map(() => processStripeWebhookEvent(event)));
  expect(handler.processRetreatCheckoutCompleted).toHaveBeenCalledTimes(2);
  expect(await saved(event)).toMatchObject({ status: "processed", errorMessage: null });
});

it("takes over from a crashed attempt only once its time is up", async () => {
  const event = checkout();
  await processStripeWebhookEvent(event);
  const interrupt = (processingUntil: Date) =>
    db.billingEvent.update({
      where: { providerEventId: event.id },
      data: { status: "received", processingToken: "crashed", processingUntil },
    });
  await interrupt(new Date(Date.now() + 60_000));
  await expect(processStripeWebhookEvent(event)).rejects.toThrow("BILLING_EVENT_BUSY");
  await interrupt(new Date(0));
  expect(await processStripeWebhookEvent(event)).toEqual({ idempotent: false });
});

it("keeps a payment finished when the sales figures fail, then corrects them later", async () => {
  const event = checkout();
  const upsert = vi
    .spyOn(db.billingMetricDaily, "upsert")
    .mockRejectedValueOnce(new Error("figures unavailable"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(await processStripeWebhookEvent(event)).toEqual({ idempotent: false });
  } finally {
    upsert.mockRestore();
    log.mockRestore();
  }
  expect(await saved(event)).toMatchObject({ status: "processed", metricsPending: true });
  expect(await processStripeWebhookEvent(event)).toEqual({ idempotent: true });

  // The daily job may run on a later day, so it must update the day of the payment.
  const paidAt = new Date("2001-02-03T10:00:00Z");
  await db.billingEvent.update({
    where: { providerEventId: event.id },
    data: { processedAt: paidAt },
  });
  const date = new Date("2001-02-03T00:00:00Z");
  try {
    await refreshPendingBillingMetrics();
    expect(await saved(event)).toMatchObject({ metricsPending: false });
    expect(await db.billingMetricDaily.findUnique({ where: { date } })).toMatchObject({
      cashCollectedPence: 900,
    });
  } finally {
    await db.billingMetricDaily.deleteMany({ where: { date } });
  }
});
