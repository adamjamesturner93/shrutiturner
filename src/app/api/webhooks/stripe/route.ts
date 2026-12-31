import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import Stripe from "stripe";
import { getStripeClient } from "@/lib/billing/stripe-client";
import { processStripeWebhookEvent } from "@/lib/billing/billing-service";

function getSignature(request: Request) {
  return request.headers.get("stripe-signature") || "";
}

export async function POST(request: Request) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json({ message: "Stripe webhook secret not configured." }, { status: 501 });
  }

  try {
    const payload = await request.text();
    const signature = getSignature(request);

    const stripe = getStripeClient();
    const event = stripe.webhooks.constructEvent(payload, signature, webhookSecret);

    await processStripeWebhookEvent(event as Stripe.Event);
    revalidateTag("retreats-public", "max");
    return NextResponse.json({ ok: true });
  } catch (error) {
    // Another delivery of this event is being handled. Stripe tries again if that one fails.
    if (error instanceof Error && error.message === "BILLING_EVENT_BUSY") {
      return NextResponse.json(
        { message: "This event is already being handled." },
        { status: 409 }
      );
    }
    console.error("POST /api/webhooks/stripe failed", error);
    return NextResponse.json({ message: "Webhook processing failed." }, { status: 400 });
  }
}
