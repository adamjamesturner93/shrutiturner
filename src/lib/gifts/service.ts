import { z } from "zod";
import {
  stirlingGiftTerms,
  stirlingGiftRefund,
  needsRefundReview,
  reviewedRefund,
} from "@/lib/retreats/stirling";
import { getWorkshopPayment } from "@/lib/retreats/workshop-payment";
import { calculateRetreatNonRefundableAmount } from "@/lib/retreats/pricing";
import {
  AcceptanceType,
  GiftPurchaseStatus,
  RetreatCancellationSource,
  RetreatCancellationStatus,
  RetreatBookingStatus,
  RetreatPaymentStatus,
} from "@prisma/client";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import {
  assignRoomUnitAfterPayment,
  ensureRetreatOnlineAccessEntitlement,
  hasPublicEventPage,
  isLapsedRetreatPlaceFree,
  lockRetreatDate,
} from "@/lib/retreats/service";
import {
  returnUnappliedPayment,
  sendPaymentFailedEmail,
  sendReturnEmails,
} from "@/lib/retreats/unapplied-payment";
import { formatEventDates, getEventNoun } from "@/lib/retreats/presentation";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { assertNoResourceDisputeHold } from "@/lib/billing/dispute-service";
import { getStripeClient } from "@/lib/billing/stripe-client";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import GiftPurchaseConfirmationEmail from "@/emails/gift-purchase-confirmation";
import GiftRedemptionEmail from "@/emails/gift-redemption";
import RetreatBookingAdminEmail from "@/emails/retreat-booking-admin";
import RetreatGiftRefundEmail from "@/emails/retreat-gift-refund";
import RetreatCancellationEmail, {
  RetreatCancellationAdminEmail,
} from "@/emails/retreat-cancellation";
import { assertCurrentAcceptances } from "@/lib/legal/acceptance-service";
import { calculateRetreatRefund } from "@/lib/retreats/pricing";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { needsExerciseChecks } from "@/lib/retreats/educational-settings";
import { getWorkshopSetupState } from "@/lib/retreats/workshop-setup";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";
import { inviteRetreatBookingAttendees } from "@/lib/retreats/registration-service";
import { getAdminEmailAllowlist } from "@/lib/env";

export type PublicGiftRedemptionState =
  | { state: "invalid"; gift: null }
  | { state: "expired"; gift: null }
  | { state: "event_ended"; gift: null }
  | { state: "cancellation_pending"; gift: null }
  | {
      state: "pending_payment" | "available" | "redeemed";
      gift: {
        id: string;
        code: string;
        type: "retreat";
        status: GiftPurchaseStatus;
        productTitle: string;
        purchaserName: string;
        recipientName: string;
        recipientMessage: string | null;
        redemptionUrl: string;
        redeemedAt: string | null;
        retreat: null | {
          retreatSlug: string;
          retreatTitle: string;
          retreatType: string;
          eventNoun: "retreat" | "workshop";
          roomLabel: string;
          dates: string;
          guestsIncluded: number;
        };
      };
    };

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function normalizeText(value: string, max: number) {
  return value.trim().slice(0, max);
}

async function lockGiftPurchase(
  tx: Parameters<Parameters<typeof db.$transaction>[0]>[0],
  giftPurchaseId: string
) {
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtext(${`gift-purchase:${giftPurchaseId}`})) IS NULL AS "acquired"
  `;
}

function formatCurrency(pence: number, currency = "GBP") {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(pence / 100);
}

async function sendRetreatGiftAdminNotification(giftId: string) {
  const gift = await db.giftPurchase.findUnique({
    where: { id: giftId },
    include: { retreatDate: true, retreatRoomOption: true },
  });
  if (!gift?.retreatDate) return;

  const adminUrl = buildAbsoluteUrl(`/admin/retreats/${gift.retreatDate.id}`);
  await sendRetreatOperationalEmail({
    subject: `New ${getEventNoun(gift.retreatDate)} gift: ${gift.retreatDate!.retreatTitleSnapshot}`,
    react: RetreatBookingAdminEmail({
      eventNoun: getEventNoun(gift.retreatDate),
      purchaserName: `${gift.purchaserFirstName} ${gift.purchaserLastName}`.trim(),
      purchaserEmail: gift.purchaserEmail,
      retreatName: gift.retreatDate!.retreatTitleSnapshot,
      retreatDates: formatEventDates(gift.retreatDate!),
      selection: gift.retreatRoomOption?.label || "Place",
      guestCount: gift.retreatGuestCount || 1,
      paymentSummary: `${formatCurrency(gift.totalPaidPence, gift.currency)} received in full.`,
      adminUrl,
      isGift: true,
      recipientEmail: gift.recipientEmail,
    }),
    textBody: `New gift purchase for ${gift.retreatDate!.retreatTitleSnapshot}\nPurchaser: ${gift.purchaserFirstName} ${gift.purchaserLastName} (${gift.purchaserEmail})\nRecipient: ${gift.recipientEmail}\nSelection: ${gift.retreatRoomOption?.label || "Place"}\nPaid: ${formatCurrency(gift.totalPaidPence, gift.currency)}\nOpen: ${adminUrl}`,
    tag: "retreat-gift-admin",
    templateKey: "retreat-gift-admin",
    metadata: { giftPurchaseId: gift.id, retreatDateId: gift.retreatDate!.id },
    dispatchMode: "immediate_best_effort",
  });
}

async function sendGiftDeliveryEmail(giftId: string) {
  const gift = await db.giftPurchase.findUnique({
    where: { id: giftId },
    include: { retreatDate: { select: { externalDateId: true } } },
  });
  if (!gift || gift.deliveryEmailSentAt) return;

  const refundNotes = stirlingGiftTerms(gift.code, gift.retreatDate)?.notice;
  const redemptionUrl = buildAbsoluteUrl(`/gift/redeem/${gift.code}`);
  const to = gift.deliveryTarget === "recipient" ? gift.recipientEmail : gift.purchaserEmail;

  await sendPostmarkReactEmail({
    to,
    subject:
      gift.deliveryTarget === "recipient"
        ? `${gift.purchaserFirstName} sent you a gift`
        : `Your gift link for ${gift.productTitleSnapshot}`,
    react: GiftRedemptionEmail({
      recipientName: `${gift.recipientFirstName} ${gift.recipientLastName}`.trim(),
      purchaserName: `${gift.purchaserFirstName} ${gift.purchaserLastName}`.trim(),
      productTitle: gift.productTitleSnapshot,
      giftMessage: gift.recipientMessage,
      redemptionUrl,
      refundNotes,
      sendToBuyer: gift.deliveryTarget === "buyer",
    }),
    textBody:
      (gift.deliveryTarget === "recipient"
        ? `${gift.purchaserFirstName} ${gift.purchaserLastName} has sent you a gift for ${gift.productTitleSnapshot}.\nRedeem it here: ${redemptionUrl}`
        : `Your gift link for ${gift.productTitleSnapshot} is ready.\nOpen it here: ${redemptionUrl}`) +
      (refundNotes ? `\n${refundNotes}` : ""),
    tag: "gift-delivery",
    templateKey: "gift-delivery",
    metadata: {
      giftPurchaseId: gift.id,
      giftType: gift.type,
      code: gift.code,
    },
    dispatchMode: "immediate_best_effort",
  });
  await db.giftPurchase.updateMany({
    where: { id: gift.id, deliveryEmailSentAt: null },
    data: { deliveryEmailSentAt: new Date() },
  });
}

/** Tells the buyer their gift is on its way. When they share the link themselves, that email does. */
async function sendGiftPurchaseConfirmationEmail(giftId: string) {
  const gift = await db.giftPurchase.findUnique({
    where: { id: giftId },
    include: { retreatDate: true },
  });
  if (!gift?.retreatDate || gift.deliveryTarget !== "recipient") return;

  const recipientName = `${gift.recipientFirstName} ${gift.recipientLastName}`.trim();
  const eventDates = formatEventDates(gift.retreatDate);
  const amountPaid = formatCurrency(gift.totalPaidPence, gift.currency);
  const refundNotes = stirlingGiftTerms(gift.code, gift.retreatDate)?.notice;
  const manageUrl = buildAbsoluteUrl(
    gift.purchaserUserId
      ? "/dashboard/retreats"
      : `/login?email=${encodeURIComponent(gift.purchaserEmail)}&redirect=${encodeURIComponent("/dashboard/retreats")}`
  );
  await sendPostmarkReactEmail({
    to: gift.purchaserEmail,
    subject: `Your gift for ${recipientName}: ${gift.retreatDate.retreatTitleSnapshot}`,
    react: GiftPurchaseConfirmationEmail({
      firstName: gift.purchaserFirstName,
      recipientName,
      recipientEmail: gift.recipientEmail,
      eventName: gift.retreatDate.retreatTitleSnapshot,
      eventDates,
      amountPaid,
      manageUrl,
      refundNotes,
    }),
    textBody: `Your gift is confirmed. ${recipientName}'s place at ${gift.retreatDate.retreatTitleSnapshot} is reserved, and we're emailing the gift to ${gift.recipientEmail}.\nWhen: ${eventDates}\nPaid: ${amountPaid}${refundNotes ? `\n${refundNotes}` : ""}\nView your gift: ${manageUrl}\nIf that email address isn't right, reply to this email and we'll correct it.`,
    tag: "gift-purchase-confirmation",
    templateKey: "gift-purchase-confirmation",
    metadata: { giftPurchaseId: gift.id, retreatDateId: gift.retreatDate.id },
    dispatchMode: "immediate_best_effort",
  });
}

const openGiftCancellation = [
  RetreatCancellationStatus.requested,
  RetreatCancellationStatus.approved,
  RetreatCancellationStatus.processing,
  RetreatCancellationStatus.failed,
];

export async function correctRetreatGiftRecipient(input: {
  retreatDateId: string;
  giftPurchaseId: string;
  recipientEmail: string;
  actorUserId: string;
}) {
  const recipientEmail = normalizeEmail(input.recipientEmail);
  if (!recipientEmail || !recipientEmail.includes("@")) throw new Error("INVALID_EMAIL");
  const gift = await db.giftPurchase.findFirst({
    where: {
      id: input.giftPurchaseId,
      retreatDateId: input.retreatDateId,
      type: "retreat",
      status: { in: [GiftPurchaseStatus.purchased, GiftPurchaseStatus.redeemed] },
    },
    include: { retreatBooking: true },
  });
  if (!gift) throw new Error("NOT_FOUND");
  if (gift.status === GiftPurchaseStatus.redeemed && gift.retreatBooking) {
    throw new Error("GIFT_ALREADY_REDEEMED");
  }
  const previousEmail = gift.recipientEmail;
  await db.giftPurchase.update({
    where: { id: gift.id },
    data: { recipientEmail, deliveryTarget: "recipient", deliveryEmailSentAt: null },
  });
  await sendGiftDeliveryEmail(gift.id);
  await createAdminActionLog({
    actorUserId: input.actorUserId,
    actionType: "retreat_gift_recipient_corrected",
    targetType: "gift_purchase",
    targetId: gift.id,
    oldValueJson: { recipientEmail: previousEmail },
    newValueJson: { recipientEmail },
  });
  return { id: gift.id, recipientEmail, resent: true };
}

export async function resendRetreatGiftInvitation(input: {
  retreatDateId: string;
  giftPurchaseId: string;
  actorUserId: string;
}) {
  const gift = await db.giftPurchase.findFirst({
    where: {
      id: input.giftPurchaseId,
      retreatDateId: input.retreatDateId,
      type: "retreat",
      status: GiftPurchaseStatus.purchased,
    },
    select: { id: true },
  });
  if (!gift) throw new Error("NOT_FOUND");
  await db.giftPurchase.update({ where: { id: gift.id }, data: { deliveryEmailSentAt: null } });
  await sendGiftDeliveryEmail(gift.id);
  await createAdminActionLog({
    actorUserId: input.actorUserId,
    actionType: "retreat_gift_invitation_resent",
    targetType: "gift_purchase",
    targetId: gift.id,
  });
  return { id: gift.id, resent: true };
}

/**
 * Lets a buyer send their gift again, to a corrected address if they give one. Only that address can
 * redeem it, so a link sent to the wrong person stops working. A gift the buyer is sharing themselves
 * always goes back to the buyer, because it may be a surprise.
 */
export async function resendMyRetreatGift(input: {
  giftPurchaseId: string;
  userId: string;
  recipientEmail?: string;
}) {
  const recipientEmail =
    input.recipientEmail === undefined ? undefined : normalizeEmail(input.recipientEmail);
  if (recipientEmail !== undefined && !z.email().safeParse(recipientEmail).success)
    throw new Error("INVALID_EMAIL");
  const gift = await db.giftPurchase.findFirst({
    where: { id: input.giftPurchaseId, purchaserUserId: input.userId, type: "retreat" },
    select: { id: true, status: true },
  });
  if (!gift) throw new Error("NOT_FOUND");
  if (gift.status === GiftPurchaseStatus.redeemed) throw new Error("GIFT_ALREADY_REDEEMED");
  const available = {
    id: gift.id,
    status: GiftPurchaseStatus.purchased,
    retreatDate: { status: { not: "cancelled" as const }, startsAt: { gt: new Date() } },
    cancellationRequests: {
      none: { status: { in: openGiftCancellation } },
    },
  };
  // Checked and changed in one step, so it can't cross with someone redeeming the gift.
  const { count } = await db.giftPurchase.updateMany({
    where: {
      ...available,
      OR: [
        { deliveryEmailSentAt: null },
        { deliveryEmailSentAt: { lt: new Date(Date.now() - 60_000) } },
      ],
    },
    data: { deliveryEmailSentAt: null, ...(recipientEmail ? { recipientEmail } : {}) },
  });
  if (!count)
    throw new Error(
      (await db.giftPurchase.count({ where: available }))
        ? "GIFT_RECENTLY_SENT"
        : "GIFT_NOT_AVAILABLE"
    );
  await sendGiftDeliveryEmail(gift.id);
}

async function refundGiftPaymentReceivedAfterEventCancellation(giftPurchaseId: string) {
  const gift = await db.giftPurchase.findUnique({
    where: { id: giftPurchaseId },
    include: {
      retreatDate: { select: { status: true } },
      cancellationRequests: {
        where: { source: RetreatCancellationSource.event_cancelled },
        orderBy: { requestedAt: "desc" },
        take: 1,
      },
    },
  });
  if (gift?.retreatDate?.status !== "cancelled") return false;

  const request = gift.cancellationRequests[0];
  if (!request?.requestedByUserId) {
    console.error("Cancelled retreat gift payment has no event cancellation request", {
      giftPurchaseId,
    });
    return true;
  }
  const refundableAmountPence = Math.max(gift.totalPaidPence - gift.refundedAmountPence, 0);
  await db.giftCancellationRequest.update({
    where: { id: request.id },
    data: {
      status: RetreatCancellationStatus.requested,
      refundableAmountPence,
      policySnapshotJson: {
        source: "event_cancelled",
        fullRefund: true,
        actualPaidPence: refundableAmountPence,
        refundableAmountPence,
        paymentReceivedAfterCancellation: true,
      },
      reviewedAt: null,
      completedAt: null,
    },
  });
  await approveGiftCancellation({
    requestId: request.id,
    actorUserId: request.requestedByUserId,
    reason: request.reason,
  }).catch((error) => {
    console.error("Failed to refund gift payment received after retreat cancellation", error);
  });
  return true;
}

export async function processGiftPurchaseCheckoutCompleted(session: Stripe.Checkout.Session) {
  const kind = session.metadata?.kind;
  if (kind !== "retreat_gift") {
    return false;
  }

  const giftPurchaseId = session.metadata?.giftPurchaseId;
  if (!giftPurchaseId) return false;

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;

  const gift = await db.giftPurchase.findUnique({
    where: { id: giftPurchaseId },
    select: {
      id: true,
      status: true,
      deliveryEmailSentAt: true,
      stripePromotionCodeId: true,
      stripeCheckoutSessionId: true,
      totalPaidPence: true,
      originalTotalPence: true,
      currency: true,
      retreatDate: true,
      expiresAt: true,
      retreatGuestCount: true,
      retreatRoomOptionId: true,
      stripePaymentIntentId: true,
      purchaserEmail: true,
      purchaserFirstName: true,
    },
  });
  if (!gift) return false;
  // Some payment methods finish later. Stripe tells us again once the money has arrived.
  if (session.payment_status === "unpaid") return true;
  const workshopPayment =
    session.metadata?.workshopDiscountVersion === "2" && gift.retreatDate
      ? await getWorkshopPayment({
          sessionId: session.id,
          expectedSessionId: gift.stripeCheckoutSessionId,
          reference: { giftPurchaseId },
          currency: gift.currency,
          productId: gift.retreatDate.stripeWorkshopProductId,
          originalTotalPence: gift.originalTotalPence ?? gift.totalPaidPence,
          items: [{ id: gift.id, originalPence: gift.originalTotalPence ?? gift.totalPaidPence }],
        })
      : null;

  if (
    !workshopPayment &&
    gift.stripePromotionCodeId &&
    (session.id !== gift.stripeCheckoutSessionId ||
      session.amount_total !== gift.totalPaidPence ||
      !["paid", "no_payment_required"].includes(session.payment_status))
  )
    throw new Error("WORKSHOP_PAYMENT_MISMATCH");
  // Otherwise only a free gift can be complete without a payment.
  if (
    session.payment_status !== "paid" &&
    !workshopPayment &&
    !gift.stripePromotionCodeId &&
    gift.totalPaidPence > 0
  )
    throw new Error("GIFT_PAYMENT_MISMATCH");
  const retreatDate = gift.retreatDate;
  const paidWith = workshopPayment?.paymentIntentId || paymentIntentId || null;
  const outcome = await db.$transaction(async (tx) => {
    if (kind === "retreat_gift" && retreatDate) {
      // Notices can overlap, so decide from what is saved now, with the date locked.
      await lockRetreatDate(tx, retreatDate.id);
      const current = await tx.giftPurchase.findUniqueOrThrow({
        where: { id: giftPurchaseId },
        include: { retreatDate: true },
      });
      if (current.purchasedAt) return "settled";
      const cancelled = current.retreatDate.status === "cancelled";
      const open =
        current.status === GiftPurchaseStatus.pending_payment ||
        current.status === GiftPurchaseStatus.expired;
      const giveBack = async () => {
        const reason = cancelled ? ("cancelled" as const) : ("unavailable" as const);
        // A free gift has no payment to return, so tell the buyer only the first time.
        if (!paidWith && !open) return "settled";
        await tx.giftPurchase.update({
          where: { id: giftPurchaseId },
          data: {
            status: GiftPurchaseStatus.cancelled,
            stripePaymentIntentId: paidWith || undefined,
          },
        });
        return { reason };
      };
      if (current.status === GiftPurchaseStatus.cancelled) return giveBack();
      if (!open) return "settled";
      // A hold that is still running keeps its place.
      const holdEnded =
        current.status === GiftPurchaseStatus.expired ||
        Boolean(current.expiresAt && current.expiresAt <= new Date());
      if (
        cancelled ||
        (holdEnded &&
          !(await isLapsedRetreatPlaceFree(tx, {
            retreatDate: current.retreatDate,
            guestCount: current.retreatGuestCount ?? 1,
            roomOptionId: current.retreatRoomOptionId,
            bookings: 1,
          })))
      )
        return giveBack();
    }
    const claimed = await tx.giftPurchase.updateMany({
      where: {
        id: giftPurchaseId,
        status: { in: [GiftPurchaseStatus.pending_payment, GiftPurchaseStatus.expired] },
      },
      data: {
        status: GiftPurchaseStatus.purchased,
        purchasedAt: new Date(),
        stripePaymentIntentId: workshopPayment?.paymentIntentId || paymentIntentId || undefined,
        expiresAt: null,
        ...(workshopPayment
          ? {
              totalPaidPence: workshopPayment.totalPence,
              originalTotalPence: workshopPayment.originalTotalPence,
              promotionDiscountPence: workshopPayment.promotionDiscountPence,
              promotionCodeSnapshot: workshopPayment.promotionCodeSnapshot,
              stripePromotionCodeId: workshopPayment.stripePromotionCodeId,
              nonRefundableAmountPence: calculateRetreatNonRefundableAmount({
                retreatType: gift.retreatDate?.retreatType === "online" ? "online" : "in_person",
                totalPence: workshopPayment.totalPence,
                depositPence: 0,
              }),
            }
          : {}),
      },
    });
    return claimed.count > 0 ? "applied" : "settled";
  });
  if (typeof outcome === "object") {
    if (paidWith)
      await returnUnappliedPayment({
        reference: { giftPurchaseId },
        reason: outcome.reason,
        paymentIntentId: paidWith,
      });
    else
      await sendReturnEmails(
        {
          to: gift.purchaserEmail,
          firstName: gift.purchaserFirstName,
          retreatDate,
          about: { giftPurchaseId },
          amountPence: 0,
          currency: gift.currency,
        },
        outcome.reason,
        "free"
      );
    return true;
  }
  const purchaseCompletedNow = outcome === "applied";

  if (
    kind === "retreat_gift" &&
    (await refundGiftPaymentReceivedAfterEventCancellation(giftPurchaseId))
  ) {
    return true;
  }

  if (!purchaseCompletedNow && gift.status !== GiftPurchaseStatus.purchased) return true;

  if (!gift.deliveryEmailSentAt) {
    await sendGiftDeliveryEmail(giftPurchaseId).catch((error) => {
      console.error("Failed to send gift delivery email", error);
    });
  }

  if (kind === "retreat_gift" && purchaseCompletedNow) {
    await sendGiftPurchaseConfirmationEmail(giftPurchaseId).catch((error) => {
      console.error("Failed to send gift purchase confirmation email", error);
    });
    await sendRetreatGiftAdminNotification(giftPurchaseId).catch((error) => {
      console.error("Failed to send retreat gift admin notification", error);
    });
  }

  return true;
}

/** A payment method that finishes later has failed, so no money arrived. */
export async function processGiftPurchaseCheckoutFailed(session: Stripe.Checkout.Session) {
  const kind = session.metadata?.kind;
  const giftPurchaseId = session.metadata?.giftPurchaseId;
  if (!giftPurchaseId || kind !== "retreat_gift") return false;
  const gift = await db.giftPurchase.findUnique({
    where: { id: giftPurchaseId },
    include: { retreatDate: true },
  });
  if (!gift) return false;
  const failed = await db.giftPurchase.updateMany({
    where: {
      id: giftPurchaseId,
      status: { in: [GiftPurchaseStatus.pending_payment, GiftPurchaseStatus.expired] },
    },
    data: { status: GiftPurchaseStatus.cancelled },
  });
  if (failed.count && gift.retreatDate)
    await sendPaymentFailedEmail(
      {
        to: gift.purchaserEmail,
        firstName: gift.purchaserFirstName,
        retreatDate: gift.retreatDate,
        about: { giftPurchaseId },
      },
      false
    );
  return true;
}

export async function getGiftRedemptionState(code: string): Promise<PublicGiftRedemptionState> {
  const gift = await db.giftPurchase.findUnique({
    where: { code },
    include: {
      retreatDate: true,
      retreatRoomOption: true,
      retreatBooking: true,
      cancellationRequests: { orderBy: { requestedAt: "desc" }, take: 1 },
    },
  });

  // Gifts of retired small-group programmes can no longer be redeemed.
  if (!gift || gift.type !== "retreat") return { state: "invalid", gift: null };

  if (
    gift.cancellationRequests[0] &&
    ["requested", "approved", "processing", "failed"].includes(gift.cancellationRequests[0].status)
  ) {
    return { state: "cancellation_pending", gift: null };
  }

  const now = new Date();
  if (
    gift.status === GiftPurchaseStatus.expired ||
    gift.status === GiftPurchaseStatus.cancelled ||
    gift.status === GiftPurchaseStatus.refunded ||
    (gift.expiresAt && gift.expiresAt < now && gift.status !== GiftPurchaseStatus.redeemed)
  ) {
    return { state: "expired", gift: null };
  }

  if (
    gift.status !== GiftPurchaseStatus.redeemed &&
    gift.retreatDate &&
    gift.retreatDate.endsAt <= now
  ) {
    return { state: "event_ended", gift: null };
  }

  const redemptionState =
    gift.status === GiftPurchaseStatus.redeemed
      ? "redeemed"
      : gift.status === GiftPurchaseStatus.pending_payment
        ? "pending_payment"
        : "available";

  return {
    state: redemptionState,
    gift: {
      id: gift.id,
      code: gift.code,
      type: gift.type,
      status: gift.status,
      productTitle: gift.productTitleSnapshot,
      purchaserName: `${gift.purchaserFirstName} ${gift.purchaserLastName}`.trim(),
      recipientName: `${gift.recipientFirstName} ${gift.recipientLastName}`.trim(),
      recipientMessage: gift.recipientMessage,
      redemptionUrl: buildAbsoluteUrl(`/gift/redeem/${gift.code}`),
      redeemedAt: gift.redeemedAt?.toISOString() || null,
      retreat:
        gift.retreatDate && gift.retreatRoomOption
          ? {
              retreatSlug: gift.retreatDate.retreatSlug,
              retreatTitle: gift.retreatDate.retreatTitleSnapshot,
              retreatType: gift.retreatDate.retreatType,
              roomLabel: gift.retreatRoomOption.label,
              eventNoun: getEventNoun(gift.retreatDate),
              dates: formatEventDates(gift.retreatDate),
              guestsIncluded: gift.retreatGuestCount ?? gift.retreatRoomOption.guestsIncluded,
            }
          : null,
    },
  };
}

export async function getGiftRecipientWorkshopSetupState(code: string, userId: string) {
  const [gift, user] = await Promise.all([
    db.giftPurchase.findUnique({
      where: { code },
      include: {
        retreatDate: true,
        cancellationRequests: {
          where: {
            status: {
              in: [
                RetreatCancellationStatus.requested,
                RetreatCancellationStatus.approved,
                RetreatCancellationStatus.processing,
                RetreatCancellationStatus.failed,
              ],
            },
          },
          orderBy: { requestedAt: "desc" },
          take: 1,
        },
      },
    }),
    db.user.findUnique({ where: { id: userId }, select: { email: true } }),
  ]);
  if (!gift || !user || gift.type !== "retreat" || gift.retreatDate?.retreatType !== "online") {
    throw new Error("NOT_FOUND");
  }
  if (normalizeEmail(gift.recipientEmail) !== normalizeEmail(user.email)) {
    throw new Error("RECIPIENT_EMAIL_MISMATCH");
  }
  if (
    gift.status !== GiftPurchaseStatus.purchased ||
    gift.cancellationRequests.length > 0 ||
    gift.retreatDate.endsAt <= new Date()
  ) {
    throw new Error("GIFT_NOT_READY");
  }
  return {
    title: gift.retreatDate.retreatTitleSnapshot,
    startsAt: gift.retreatDate.startsAt.toISOString(),
    timezone: gift.retreatDate.timezone,
    setup: await getWorkshopSetupState(userId, {
      exerciseChecks: needsExerciseChecks(gift.retreatDate),
    }),
  };
}

export async function refundUnredeemedRetreatGift(input: {
  retreatDateId: string;
  giftPurchaseId: string;
  actorUserId: string;
  refundAmountPence?: number;
  reviewedAmountPence?: unknown;
}) {
  const gift = await db.giftPurchase.findFirst({
    where: {
      id: input.giftPurchaseId,
      retreatDateId: input.retreatDateId,
      type: "retreat",
    },
    include: {
      retreatDate: true,
      retreatBooking: true,
      cancellationRequests: {
        where: { status: { in: ["requested", "processing", "approved", "failed"] } },
        take: 1,
      },
    },
  });
  if (!gift?.retreatDate) throw new Error("NOT_FOUND");
  if (gift.retreatBooking || gift.status === GiftPurchaseStatus.redeemed) {
    throw new Error("GIFT_ALREADY_REDEEMED");
  }
  if (gift.status === GiftPurchaseStatus.refunded) return gift;
  if (
    gift.status !== GiftPurchaseStatus.purchased &&
    !(gift.status === GiftPurchaseStatus.cancelled && !gift.stripeRefundId)
  ) {
    throw new Error("GIFT_NOT_REFUNDABLE");
  }
  if (!gift.stripePaymentIntentId && gift.totalPaidPence > 0) {
    throw new Error("GIFT_PAYMENT_INTENT_MISSING");
  }

  const actualPaidPence = Math.max(gift.totalPaidPence - gift.refundedAmountPence, 0);
  const exception = stirlingGiftRefund(gift, gift.retreatDate, new Date());
  if (exception && input.refundAmountPence === undefined && gift.cancellationRequests.length)
    throw new Error("GIFT_NOT_REFUNDABLE");
  const policyRefundPence = exception
    ? reviewedRefund(
        input.refundAmountPence ?? input.reviewedAmountPence,
        exception.refundableAmountPence,
        actualPaidPence
      )
    : calculateRetreatRefund({
        actualPaidPence,
        nonRefundableAmountPence: Math.min(gift.nonRefundableAmountPence, gift.totalPaidPence),
        startsAt: gift.retreatDate.startsAt,
        requestedAt: new Date(),
        retreatType: gift.retreatDate.retreatType === "online" ? "online" : "in_person",
      });
  const refundableAmountPence = Math.min(
    input.refundAmountPence ?? policyRefundPence,
    actualPaidPence
  );

  await db.giftPurchase.update({
    where: { id: gift.id },
    data: { status: GiftPurchaseStatus.cancelled },
  });

  try {
    const stripeRefund =
      refundableAmountPence > 0
        ? await getStripeClient().refunds.create(
            {
              payment_intent: gift.stripePaymentIntentId!,
              amount: refundableAmountPence,
              reason: "requested_by_customer",
              metadata: {
                giftPurchaseId: gift.id,
                retreatDateId: gift.retreatDate.id,
              },
            },
            { idempotencyKey: `retreat-gift-refund-${gift.id}` }
          )
        : null;

    const updated = await db.giftPurchase.update({
      where: { id: gift.id },
      data: {
        status: GiftPurchaseStatus.refunded,
        refundedAmountPence: refundableAmountPence,
        stripeRefundId: stripeRefund?.id || null,
        refundedAt: new Date(),
      },
    });
    await Promise.allSettled([
      sendPostmarkReactEmail({
        to: gift.purchaserEmail,
        subject: `${gift.retreatDate.retreatTitleSnapshot}: gift purchase cancelled`,
        react: RetreatGiftRefundEmail({
          firstName: gift.purchaserFirstName,
          retreatName: gift.retreatDate.retreatTitleSnapshot,
          refundAmount: refundableAmountPence
            ? formatCurrency(refundableAmountPence, gift.currency)
            : null,
        }),
        textBody: `Your unredeemed gift purchase for ${gift.retreatDate.retreatTitleSnapshot} has been cancelled. ${refundableAmountPence ? `Refund submitted: ${formatCurrency(refundableAmountPence, gift.currency)}.` : "No refund is due."}`,
        tag: "retreat-gift-refund",
        templateKey: "retreat-gift-refund",
        metadata: { giftPurchaseId: gift.id, retreatDateId: gift.retreatDate.id },
        dispatchMode: "immediate_best_effort",
      }),
      createAdminActionLog({
        actorUserId: input.actorUserId,
        actionType: "retreat_gift_refunded",
        targetType: "gift_purchase",
        targetId: gift.id,
        metadataJson: { refundableAmountPence, stripeRefundId: stripeRefund?.id || null },
      }),
    ]);
    return updated;
  } catch (error) {
    await db.giftPurchase.updateMany({
      where: { id: gift.id, status: GiftPurchaseStatus.cancelled, stripeRefundId: null },
      data: { status: GiftPurchaseStatus.purchased },
    });
    throw error;
  }
}

export async function requestGiftCancellation(input: {
  giftPurchaseId: string;
  userId: string;
  userEmail: string;
  reason?: string | null;
}) {
  const requestedAt = new Date();
  const reason = normalizeText(input.reason || "", 2000) || null;
  const result = await db.$transaction(async (tx) => {
    await lockGiftPurchase(tx, input.giftPurchaseId);
    const gift = await tx.giftPurchase.findFirst({
      where: { id: input.giftPurchaseId, purchaserUserId: input.userId, type: "retreat" },
      include: {
        retreatDate: true,
        retreatBooking: true,
        cancellationRequests: { orderBy: { requestedAt: "desc" }, take: 1 },
      },
    });
    if (!gift?.retreatDate) throw new Error("NOT_FOUND");
    if (gift.retreatBooking || gift.status === GiftPurchaseStatus.redeemed) {
      throw new Error("GIFT_ALREADY_REDEEMED");
    }
    if (gift.status !== GiftPurchaseStatus.purchased || gift.retreatDate.startsAt <= requestedAt) {
      throw new Error("GIFT_CANCELLATION_NOT_AVAILABLE");
    }
    const latest = gift.cancellationRequests[0];
    if (
      latest &&
      (
        [
          RetreatCancellationStatus.requested,
          RetreatCancellationStatus.approved,
          RetreatCancellationStatus.processing,
          RetreatCancellationStatus.failed,
        ] as RetreatCancellationStatus[]
      ).includes(latest.status)
    ) {
      return { gift, request: latest, created: false };
    }
    const actualPaidPence = Math.max(gift.totalPaidPence - gift.refundedAmountPence, 0);
    const exception = stirlingGiftRefund(gift, gift.retreatDate, requestedAt);
    const refundableAmountPence =
      exception?.refundableAmountPence ??
      calculateRetreatRefund({
        actualPaidPence,
        nonRefundableAmountPence: Math.min(gift.nonRefundableAmountPence, actualPaidPence),
        startsAt: gift.retreatDate.startsAt,
        requestedAt,
        retreatType: gift.retreatDate.retreatType === "online" ? "online" : "in_person",
      });
    const request = await tx.giftCancellationRequest.create({
      data: {
        giftPurchaseId: gift.id,
        requestedByUserId: input.userId,
        requestedByEmail: normalizeEmail(input.userEmail) || gift.purchaserEmail,
        reason,
        refundableAmountPence,
        policySnapshotJson: {
          ...exception,
          requestedAt: requestedAt.toISOString(),
          actualPaidPence,
          refundableAmountPence,
          nonRefundableAmountPence: gift.nonRefundableAmountPence,
          retreatType: gift.retreatDate.retreatType,
        },
      },
    });
    return { gift, request, created: true };
  });

  if (result.created) {
    const refundLabel = needsRefundReview(result.request)
      ? "Manual review required"
      : formatCurrency(result.request.refundableAmountPence, result.gift.currency);
    const dashboardUrl = buildAbsoluteUrl("/dashboard/retreats");
    const dates = formatEventDates(result.gift.retreatDate!);
    await Promise.allSettled([
      sendPostmarkReactEmail({
        to: result.gift.purchaserEmail,
        subject: `${result.gift.retreatDate!.retreatTitleSnapshot}: cancellation request received`,
        react: RetreatCancellationEmail({
          eventNoun: getEventNoun(result.gift.retreatDate!),
          firstName: result.gift.purchaserFirstName,
          retreatName: result.gift.retreatDate!.retreatTitleSnapshot,
          retreatDates: dates,
          status: "requested",
          refundableAmount: refundLabel,
          dashboardUrl,
          reason,
        }),
        textBody: `Your gift cancellation request has been received. Refund: ${refundLabel}.`,
        tag: "retreat-gift-cancellation-requested",
        templateKey: "retreat-gift-cancellation-requested",
        metadata: { giftPurchaseId: result.gift.id, requestId: result.request.id },
        dispatchMode: "immediate_best_effort",
      }),
      ...getAdminEmailAllowlist().map((email) =>
        sendPostmarkReactEmail({
          to: email,
          subject: `Gift cancellation request: ${result.gift.retreatDate!.retreatTitleSnapshot}`,
          react: RetreatCancellationAdminEmail({
            eventNoun: getEventNoun(result.gift.retreatDate!),
            customerName:
              `${result.gift.purchaserFirstName} ${result.gift.purchaserLastName}`.trim(),
            customerEmail: result.gift.purchaserEmail,
            retreatName: result.gift.retreatDate!.retreatTitleSnapshot,
            retreatDates: dates,
            refundableAmount: refundLabel,
            reason,
            adminUrl: buildAbsoluteUrl(`/admin/retreats/${result.gift.retreatDateId}`),
          }),
          textBody: `Review gift cancellation request ${result.request.id}.`,
          tag: "retreat-gift-cancellation-admin",
          templateKey: "retreat-gift-cancellation-admin",
          metadata: { giftPurchaseId: result.gift.id, requestId: result.request.id },
          dispatchMode: "immediate_best_effort",
        })
      ),
    ]);
  }
  return result.request;
}

export async function approveGiftCancellation(input: {
  reviewedAmountPence?: unknown;
  requestId: string;
  actorUserId: string;
  reason?: string | null;
}) {
  const request = await db.giftCancellationRequest.findUnique({
    where: { id: input.requestId },
    include: { giftPurchase: true },
  });
  if (!request) throw new Error("NOT_FOUND");
  if (request.status === RetreatCancellationStatus.completed) return request;
  if (
    !(
      [
        RetreatCancellationStatus.requested,
        RetreatCancellationStatus.failed,
      ] as RetreatCancellationStatus[]
    ).includes(request.status)
  ) {
    throw new Error("CANCELLATION_ALREADY_DECIDED");
  }
  const refundAmountPence = needsRefundReview(request)
    ? reviewedRefund(
        input.reviewedAmountPence,
        request.refundableAmountPence,
        request.giftPurchase.totalPaidPence - request.giftPurchase.refundedAmountPence
      )
    : request.refundableAmountPence;
  await db.giftCancellationRequest.update({
    where: { id: request.id, status: request.status },
    data: {
      refundableAmountPence: refundAmountPence,
      status: RetreatCancellationStatus.processing,
      reviewedByUserId: input.actorUserId,
      reviewedAt: new Date(),
      adminDecisionReason: normalizeText(input.reason || "", 2000) || null,
    },
  });
  try {
    await refundUnredeemedRetreatGift({
      retreatDateId: request.giftPurchase.retreatDateId!,
      giftPurchaseId: request.giftPurchaseId,
      actorUserId: input.actorUserId,
      refundAmountPence,
    });
    return db.giftCancellationRequest.update({
      where: { id: request.id },
      data: { status: RetreatCancellationStatus.completed, completedAt: new Date() },
      include: { giftPurchase: true },
    });
  } catch (error) {
    await db.giftCancellationRequest.update({
      where: { id: request.id },
      data: { status: RetreatCancellationStatus.failed },
    });
    throw error;
  }
}

export async function rejectGiftCancellation(input: {
  requestId: string;
  actorUserId: string;
  reason: string;
}) {
  const reason = normalizeText(input.reason, 2000);
  if (!reason) throw new Error("DECISION_REASON_REQUIRED");
  const request = await db.giftCancellationRequest.findUnique({
    where: { id: input.requestId },
    include: { giftPurchase: { include: { retreatDate: true } } },
  });
  if (!request) throw new Error("NOT_FOUND");
  if (request.status !== RetreatCancellationStatus.requested) {
    throw new Error("CANCELLATION_ALREADY_DECIDED");
  }
  const updated = await db.giftCancellationRequest.update({
    where: { id: request.id },
    data: {
      status: RetreatCancellationStatus.rejected,
      reviewedByUserId: input.actorUserId,
      reviewedAt: new Date(),
      adminDecisionReason: reason,
    },
    include: { giftPurchase: true },
  });
  if (request.giftPurchase.retreatDate) {
    const retreatDate = request.giftPurchase.retreatDate;
    await sendPostmarkReactEmail({
      to: request.giftPurchase.purchaserEmail,
      subject: `${retreatDate.retreatTitleSnapshot}: cancellation request update`,
      react: RetreatCancellationEmail({
        eventNoun: getEventNoun(retreatDate),
        firstName: request.giftPurchase.purchaserFirstName,
        retreatName: retreatDate.retreatTitleSnapshot,
        retreatDates: formatEventDates(retreatDate),
        status: "rejected",
        refundableAmount: formatCurrency(
          request.refundableAmountPence,
          request.giftPurchase.currency
        ),
        dashboardUrl: buildAbsoluteUrl("/dashboard/retreats"),
        reason: request.reason,
        decisionReason: reason,
      }),
      textBody: `Your gift cancellation request for ${retreatDate.retreatTitleSnapshot} was not approved. Reason: ${reason}`,
      tag: "retreat-gift-cancellation-rejected",
      templateKey: "retreat-gift-cancellation-rejected",
      metadata: { giftPurchaseId: request.giftPurchaseId, requestId: request.id },
      dispatchMode: "immediate_best_effort",
    }).catch((error) => {
      console.error("Failed to send gift cancellation decision email", error);
    });
  }
  return updated;
}

export async function getMyRetreatGiftPurchases(userId: string) {
  const gifts = await db.giftPurchase.findMany({
    where: {
      purchaserUserId: userId,
      type: "retreat",
    },
    include: {
      retreatDate: true,
      retreatRoomOption: true,
      cancellationRequests: { orderBy: { requestedAt: "desc" }, take: 1 },
    },
    orderBy: [{ retreatDate: { startsAt: "asc" } }, { createdAt: "desc" }],
  });

  return gifts.flatMap((gift) =>
    gift.retreatDate
      ? [
          {
            id: gift.id,
            retreatDateId: gift.retreatDate.id,
            retreatSlug: gift.retreatDate.retreatSlug,
            retreatTitle: gift.retreatDate.retreatTitleSnapshot,
            retreatType: gift.retreatDate.retreatType,
            eventKind: gift.retreatDate.eventKind,
            timezone: gift.retreatDate.timezone,
            eventPageAvailable: hasPublicEventPage(gift.retreatDate),
            location: gift.retreatDate.retreatLocationSnapshot,
            startsAt: gift.retreatDate.startsAt.toISOString(),
            endsAt: gift.retreatDate.endsAt.toISOString(),
            recipientName: `${gift.recipientFirstName} ${gift.recipientLastName}`.trim(),
            recipientEmail: gift.recipientEmail,
            roomType: gift.retreatRoomOption?.label || null,
            guestCount: gift.retreatGuestCount || 1,
            status: gift.status,
            totalPaidPence: gift.totalPaidPence,
            refundedAmountPence: gift.refundedAmountPence,
            purchasedAt: gift.purchasedAt?.toISOString() || null,
            deliveredAt: gift.deliveryEmailSentAt?.toISOString() || null,
            redeemedAt: gift.redeemedAt?.toISOString() || null,
            sharedByBuyer: gift.deliveryTarget === "buyer",
            canResend:
              gift.status === GiftPurchaseStatus.purchased &&
              gift.retreatDate.status !== "cancelled" &&
              gift.retreatDate.startsAt > new Date() &&
              !openGiftCancellation.some(
                (status) => status === gift.cancellationRequests[0]?.status
              ),
            refundNotes: stirlingGiftTerms(gift.code, gift.retreatDate)?.notice,
            cancellation: gift.cancellationRequests[0]
              ? {
                  manualReview: needsRefundReview(gift.cancellationRequests[0]),
                  id: gift.cancellationRequests[0].id,
                  status: gift.cancellationRequests[0].status,
                  refundableAmountPence: gift.cancellationRequests[0].refundableAmountPence,
                  requestedAt: gift.cancellationRequests[0].requestedAt.toISOString(),
                }
              : null,
            canRequestCancellation:
              gift.status === GiftPurchaseStatus.purchased &&
              gift.retreatDate.startsAt > new Date() &&
              !gift.cancellationRequests.some((request) =>
                ["requested", "approved", "processing", "failed"].includes(request.status)
              ),
          },
        ]
      : []
  );
}

export async function redeemGiftPurchase(input: {
  code: string;
  userId: string;
  attendeeFirstName?: string;
  attendeeLastName?: string;
  attendeeEmail?: string;
  phone?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  dietaryRequirements?: string;
  medicalConditions?: string;
  mobilityNeeds?: string;
  guestTwoFirstName?: string;
  guestTwoLastName?: string;
  guestTwoEmail?: string;
  guestTwoDietaryRequirements?: string;
}) {
  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  if (!user) throw new Error("USER_NOT_FOUND");

  const gift = await db.giftPurchase.findUnique({
    where: { code: input.code },
    include: {
      retreatDate: true,
      retreatRoomOption: true,
      retreatBooking: true,
    },
  });
  if (!gift || gift.type !== "retreat") throw new Error("INVALID_GIFT");
  if (gift.status === GiftPurchaseStatus.redeemed) throw new Error("ALREADY_REDEEMED");
  if (gift.status !== GiftPurchaseStatus.purchased) throw new Error("GIFT_NOT_READY");
  if (gift.expiresAt && gift.expiresAt < new Date()) throw new Error("GIFT_EXPIRED");
  if (gift.retreatDate && gift.retreatDate.endsAt <= new Date()) throw new Error("EVENT_ENDED");
  await assertNoResourceDisputeHold("gift_purchase", gift.id);

  if (normalizeEmail(user.email || "") !== normalizeEmail(gift.recipientEmail)) {
    throw new Error("RECIPIENT_EMAIL_MISMATCH");
  }

  const attendeeFirstName = normalizeText(
    input.attendeeFirstName || user.firstName || gift.recipientFirstName,
    80
  );
  const attendeeLastName = normalizeText(
    input.attendeeLastName || user.lastName || gift.recipientLastName,
    80
  );
  const attendeeEmail = normalizeEmail(user.email || gift.recipientEmail);

  if (!attendeeFirstName || !attendeeLastName || !attendeeEmail) {
    throw new Error("ATTENDEE_REQUIRED");
  }

  if (!gift.retreatDate || !gift.retreatRoomOption) {
    throw new Error("INVALID_GIFT");
  }
  const exerciseChecks = needsExerciseChecks(gift.retreatDate);
  if (gift.retreatDate.retreatType === "online") {
    const setup = await getWorkshopSetupState(user.id, { exerciseChecks });
    if (!setup.complete) throw new Error("WORKSHOP_SETUP_REQUIRED");
  }
  const giftTerms = stirlingGiftTerms(gift.code, gift.retreatDate);
  const retreatGuestCount = Math.max(
    gift.retreatGuestCount ?? gift.retreatRoomOption.guestsIncluded,
    1
  );
  if (
    retreatGuestCount > 1 &&
    input.guestTwoEmail &&
    normalizeEmail(input.guestTwoEmail) === attendeeEmail
  )
    throw new Error("SECOND_GUEST_EMAIL_MUST_DIFFER");
  await assertCurrentAcceptances(user.id, [
    { type: AcceptanceType.terms, surface: "retreat_gift_redemption" },
    ...(exerciseChecks
      ? [
          { type: AcceptanceType.health_waiver, surface: "retreat_gift_redemption" },
          { type: AcceptanceType.health_data, surface: "retreat_gift_redemption" },
        ]
      : []),
  ]);

  const booking = await db.$transaction(async (tx) => {
    await lockGiftPurchase(tx, gift.id);
    const currentGift = await tx.giftPurchase.findUnique({
      where: { id: gift.id },
      select: {
        status: true,
        cancellationRequests: {
          where: { status: { in: ["requested", "approved", "processing", "failed"] } },
          take: 1,
        },
      },
    });
    if (!currentGift) throw new Error("INVALID_GIFT");
    if (currentGift.status === GiftPurchaseStatus.redeemed) {
      throw new Error("ALREADY_REDEEMED");
    }
    if (currentGift.status !== GiftPurchaseStatus.purchased) {
      throw new Error("GIFT_NOT_READY");
    }
    if (currentGift.cancellationRequests.length > 0) throw new Error("GIFT_NOT_READY");
    const created = await tx.retreatBooking.create({
      data: {
        retreatDateId: gift.retreatDateId!,
        roomOptionId: gift.retreatRoomOptionId!,
        purchaserUserId: gift.purchaserUserId || undefined,
        attendeeUserId: user.id,
        purchaserFirstName: gift.purchaserFirstName,
        purchaserLastName: gift.purchaserLastName,
        purchaserEmail: gift.purchaserEmail,
        attendeeFirstName,
        attendeeLastName,
        attendeeEmail,
        phone: normalizeText(input.phone || "", 40),
        emergencyContactName: normalizeText(input.emergencyContactName || "", 120),
        emergencyContactPhone: normalizeText(input.emergencyContactPhone || "", 40),
        dietaryRequirements: normalizeText(input.dietaryRequirements || "", 1000) || null,
        medicalConditions: normalizeText(input.medicalConditions || "", 2000) || null,
        mobilityNeeds: normalizeText(input.mobilityNeeds || "", 1000) || null,
        guestTwoFirstName: normalizeText(input.guestTwoFirstName || "", 80) || null,
        guestTwoLastName: normalizeText(input.guestTwoLastName || "", 80) || null,
        guestTwoEmail: input.guestTwoEmail ? normalizeEmail(input.guestTwoEmail) : null,
        singleRoomRequested:
          gift.retreatRoomOption.bookingUnit === "whole_room" && retreatGuestCount === 1,
        roomType: gift.retreatRoomOption.label,
        roomOptionLabelSnapshot: gift.retreatRoomOption.label,
        roomOptionTypeSnapshot: gift.retreatRoomOption.roomType,
        bedPreference: gift.retreatBedPreference,
        attendeeCount: retreatGuestCount,
        guestsIncluded: retreatGuestCount,
        giftPurchaseId: gift.id,
        refundPolicySnapshotJson: giftTerms,
        promotionCodeSnapshot: gift.promotionCodeSnapshot,
        stripePromotionCodeId: gift.stripePromotionCodeId,
        originalTotalPence: gift.originalTotalPence,
        promotionDiscountPence: gift.promotionDiscountPence,
        totalPricePence: gift.totalPaidPence,
        depositAmountPence: gift.totalPaidPence,
        balanceAmountPence: 0,
        depositPaidPence: gift.totalPaidPence,
        balancePaidPence: 0,
        currency: gift.currency,
        paymentStatus: RetreatPaymentStatus.paid_in_full,
        bookingStatus: RetreatBookingStatus.paid_in_full,
        bookedAt: gift.purchasedAt || new Date(),
        depositPaidAt: gift.purchasedAt || new Date(),
        attendees: {
          create: [
            {
              userId: user.id,
              email: attendeeEmail,
              firstName: attendeeFirstName,
              lastName: attendeeLastName,
              displayName: `${attendeeFirstName} ${attendeeLastName}`.trim(),
              isPrimary: true,
              isPurchaser: attendeeEmail === normalizeEmail(gift.purchaserEmail),
              status: "claimed",
              claimedAt: new Date(),
            },
            ...(retreatGuestCount > 1 && input.guestTwoEmail
              ? [
                  {
                    email: normalizeEmail(input.guestTwoEmail),
                    firstName: normalizeText(input.guestTwoFirstName || "", 80),
                    lastName: normalizeText(input.guestTwoLastName || "", 80),
                    displayName: `${normalizeText(
                      input.guestTwoFirstName || "",
                      80
                    )} ${normalizeText(input.guestTwoLastName || "", 80)}`.trim(),
                    isPrimary: false,
                    isPurchaser:
                      normalizeEmail(input.guestTwoEmail) === normalizeEmail(gift.purchaserEmail),
                  },
                ]
              : []),
          ],
        },
        items: {
          create: {
            itemType:
              gift.retreatDate.retreatType === "online" ? "online_live_place" : "accommodation",
            inventoryPoolId: gift.retreatRoomOption.inventoryPoolId,
            roomOptionId: gift.retreatRoomOption.id,
            ratePlanId: gift.retreatRatePlanId,
            quantity: Math.max(gift.retreatRoomOption.inventoryUnitsPerBooking, 1),
            guestCount: retreatGuestCount,
            unitPricePence: gift.totalPaidPence,
            totalPricePence: gift.totalPaidPence,
            currency: gift.currency,
          },
        },
      },
    });

    await tx.giftPurchase.update({
      where: { id: gift.id },
      data: {
        status: GiftPurchaseStatus.redeemed,
        redeemedByUserId: user.id,
        redeemedAt: new Date(),
      },
    });

    return created;
  });

  await assignRoomUnitAfterPayment(booking.id);
  await inviteRetreatBookingAttendees(booking.id);
  await ensureRetreatOnlineAccessEntitlement(booking.id);
  const nextUrl = `/dashboard/retreats/${booking.id}${
    gift.retreatDate.retreatType === "online" ? "/live" : ""
  }`;
  await sendPostmarkReactEmail({
    to: attendeeEmail,
    subject: `${gift.retreatDate.retreatTitleSnapshot}: your place is confirmed`,
    react: GiftRedemptionEmail({
      recipientName: `${attendeeFirstName} ${attendeeLastName}`.trim(),
      purchaserName: `${gift.purchaserFirstName} ${gift.purchaserLastName}`.trim(),
      productTitle: gift.retreatDate.retreatTitleSnapshot,
      giftMessage: null,
      refundNotes: giftTerms?.notice,
      redemptionUrl: buildAbsoluteUrl(nextUrl),
      claimed: true,
    }),
    textBody: `Your place at ${gift.retreatDate.retreatTitleSnapshot} is linked to your account. View your booking: ${buildAbsoluteUrl(nextUrl)}${giftTerms ? `\n${giftTerms.notice}` : ""}`,
    tag: "retreat-gift-claimed",
    templateKey: "retreat-gift-claimed",
    metadata: { giftPurchaseId: gift.id, bookingId: booking.id },
    dispatchMode: "immediate_best_effort",
  });
  return { type: "retreat" as const, bookingId: booking.id, nextUrl };
}
