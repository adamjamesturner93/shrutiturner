import "server-only";
import type { RetreatDate } from "@prisma/client";
import RetreatPaymentReturnedEmail, {
  paymentReturnedCopy,
  type PaymentReturnedReason,
} from "@/emails/retreat-payment-returned";
import { getStripeClient } from "@/lib/billing/stripe-client";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";

/**
 * Refunds, in full, a payment that cannot be used: the place has gone, the booking was cancelled,
 * or the same amount was already paid. Safe to repeat for the same payment. A failed refund throws,
 * so that Stripe sends the payment notice again.
 */
export async function returnUnappliedPayment(input: {
  reason: PaymentReturnedReason;
  paymentIntentId?: string | null;
  amountPence: number | null;
  currency: string;
  to: string;
  firstName: string;
  retreatDate: Pick<RetreatDate, "id" | "retreatTitleSnapshot">;
  reference: { bookingId: string } | { giftPurchaseId: string };
}) {
  let refundId: string | undefined;
  if (input.paymentIntentId) {
    try {
      const refund = await getStripeClient().refunds.create(
        {
          payment_intent: input.paymentIntentId,
          metadata: { kind: "retreat_unapplied_payment", reason: input.reason, ...input.reference },
        },
        { idempotencyKey: `retreat-unapplied-${input.paymentIntentId}` }
      );
      refundId = refund.id;
    } catch (error) {
      if ((error as { code?: string }).code !== "charge_already_refunded") throw error;
    }
  }
  const amount = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: input.currency,
  }).format((input.amountPence ?? 0) / 100);
  const event = input.retreatDate.retreatTitleSnapshot;
  const copy = paymentReturnedCopy(input.reason, event, amount);
  const metadata = { ...input.reference, retreatDateId: input.retreatDate.id };
  const sent = await Promise.allSettled([
    sendPostmarkReactEmail({
      to: input.to,
      subject: `${event}: your payment has been refunded`,
      react: RetreatPaymentReturnedEmail({ firstName: input.firstName, ...copy }),
      textBody: `Hi ${input.firstName},\n\n${copy.heading}\n\n${copy.body}\n\n${copy.next}`,
      tag: "retreat-payment-returned",
      templateKey: "retreat-payment-returned",
      metadata,
      dispatchMode: "immediate_best_effort",
    }),
    sendRetreatOperationalEmail({
      subject: `Payment refunded automatically: ${event}`,
      react: RetreatPaymentReturnedEmail({ firstName: "Shruti", ...copy }),
      textBody: `${copy.heading}\nCustomer: ${input.to}\nAmount: ${amount}\nReason: ${input.reason}\nReference: ${Object.values(input.reference)[0]}`,
      tag: "retreat-payment-returned-admin",
      templateKey: "retreat-payment-returned-admin",
      metadata,
      dispatchMode: "immediate_best_effort",
    }),
  ]);
  for (const result of sent)
    if (result.status === "rejected")
      console.error("Failed to send a returned payment email", result.reason);
  return refundId;
}
