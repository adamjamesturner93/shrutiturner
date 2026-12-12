import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import {
  processStripeWebhookEvent,
  refreshPendingBillingMetrics,
} from "@/lib/billing/billing-service";

const prefix = "stripe-recovery-" + randomUUID();
let userId: string;
beforeAll(async () => {
  if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname))
    throw new Error("Local database required");
  userId = (await db.user.create({ data: { email: prefix + "@example.test" } })).id;
});
afterAll(async () => {
  if (!userId) return;
  await db.billingEvent.deleteMany({ where: { userId } });
  await db.user.delete({ where: { id: userId } });
});

it("grants late checkout credits once through concurrent delivery and crash recovery", async () => {
  const checkoutId = prefix + "-checkout";
  const event = {
    id: prefix,
    object: "event",
    api_version: null,
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: null,
    type: "checkout.session.completed",
    data: {
      object: {
        id: checkoutId,
        object: "checkout.session",
        amount_total: 900,
        metadata: { kind: "credits", bundleSize: "1", userId },
      } as unknown as Stripe.Checkout.Session,
    },
  } satisfies Stripe.Event;
  const attempts = await Promise.allSettled([
    processStripeWebhookEvent(event),
    processStripeWebhookEvent(event),
  ]);
  expect(attempts.some((result) => result.status === "fulfilled")).toBe(true);
  for (const result of attempts) {
    if (result.status === "rejected") expect(result.reason.message).toBe("BILLING_EVENT_BUSY");
  }
  const where = { providerEventId: event.id };
  expect(await db.billingEvent.findUnique({ where })).toMatchObject({
    status: "processed",
    metricsPending: true,
  });

  // Simulate an interrupted worker after committing the business effect.
  await db.billingEvent.update({
    where,
    data: {
      status: "received",
      processedAt: null,
      metricsPending: false,
      processingToken: "abandoned",
      processingUntil: new Date(0),
    },
  });
  await processStripeWebhookEvent(event);
  expect(await db.creditLedgerEntry.count({ where: { stripeCheckoutSessionId: checkoutId } })).toBe(
    1
  );

  const failMetrics = vi
    .spyOn(db.billingMetricDaily, "upsert")
    .mockRejectedValueOnce(new Error("metrics unavailable"));
  try {
    await expect(refreshPendingBillingMetrics()).rejects.toThrow("metrics unavailable");
  } finally {
    failMetrics.mockRestore();
  }
  expect(await processStripeWebhookEvent(event)).toEqual({ idempotent: true });
  expect(await db.billingEvent.findUnique({ where })).toMatchObject({
    status: "processed",
    metricsPending: true,
  });
  await refreshPendingBillingMetrics();
  expect(await db.billingEvent.findUnique({ where })).toMatchObject({
    status: "processed",
    metricsPending: false,
  });
});
