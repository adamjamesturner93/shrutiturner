import { after, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import Stripe from "stripe";
import { getStripeClient } from "@/lib/billing/stripe-client";
import {
  processStripeWebhookEvent,
  refreshPendingBillingMetrics,
} from "@/lib/billing/billing-service";
import { runScheduledJob } from "@/lib/admin/scheduled-job-service";

function getSignature(request: Request) {
  return request.headers.get("stripe-signature") || "";
}

export async function POST(request: Request) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json({ message: "Stripe webhook secret not configured." }, { status: 501 });
  }

  let event: Stripe.Event;
  try {
    const payload = await request.text();
    const signature = getSignature(request);

    const stripe = getStripeClient();
    event = stripe.webhooks.constructEvent(payload, signature, webhookSecret);
  } catch {
    return NextResponse.json({ message: "Webhook processing failed." }, { status: 400 });
  }
  try {
    await processStripeWebhookEvent(event);
    after(async () => {
      await runScheduledJob({
        jobName: "billing_metrics_refresh",
        triggerType: "webhook",
        run: refreshPendingBillingMetrics,
      });
    });
    revalidateTag("retreats-public", "max");
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("POST /api/webhooks/stripe failed", error);
    return NextResponse.json({ message: "Webhook processing failed." }, { status: 503 });
  }
}
