import { retreatRoomExpiresAt } from "@/lib/retreats/live-window";
import { checkoutReference } from "@/lib/analytics/purchase";
import { getWorkshopPayment } from "./workshop-payment";
import { workshopStripeProduct } from "./workshop-discounts";
import { programmeNow } from "@/lib/programmes/clock";
import { getPhysicalPoolInventory } from "./physical-inventory-service";
import {
  AcceptanceType,
  ClassRoomSetupStatus,
  GiftPurchaseStatus,
  Prisma,
  RetreatBookingStatus,
  RetreatBookingItemType,
  RetreatBookingUnit,
  RetreatDepositType,
  RetreatInventoryType,
  RetreatInstalmentKind,
  RetreatInstalmentStatus,
  RetreatOnlineAccessType,
  RetreatPaymentStatus,
  RetreatDateStatus,
  RetreatCancellationSource,
  RetreatCancellationStatus,
  RetreatRefundStatus,
  RetreatLiveRoomState,
  RetreatEventKind,
} from "@prisma/client";
import type Stripe from "stripe";
import { getRetreatCheckoutAcceptanceTypes } from "@/lib/retreats/checkout-acceptances";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "@/lib/db";
import { buildAbsoluteUrl, getBaseSiteUrl } from "@/lib/app-url";
import { getStripeClient } from "@/lib/billing/stripe-client";
import {
  assertNoResourceDisputeHold,
  assertNoUserCheckoutDisputeHold,
} from "@/lib/billing/dispute-service";
import {
  getRetreatBySlugCombined,
  getRetreatTemplates,
  getRetreatVenues,
  type RetreatCombinedContent,
  type RetreatRoomOptionContent,
  type RetreatTemplateContent,
  type RetreatVenueContent,
} from "@/lib/content";
import { assertCurrentAcceptances } from "@/lib/legal/acceptance-service";
import { getCurrentPolicyVersions } from "@/lib/legal/policy-service";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";
import {
  balanceDate,
  stirlingTerms,
  stirlingPaymentCopy,
  bookedStirlingTerms,
  retreatGiftCode,
  stirlingGiftRefund,
  registrationInstructions,
  stirlingRefund,
  needsRefundReview,
  reviewedRefund,
} from "@/lib/retreats/stirling";
import RetreatBookingEmail from "@/emails/retreat-booking";
import RetreatBalanceDueEmail from "@/emails/retreat-balance-due";
import RetreatCancellationEmail, {
  RetreatCancellationAdminEmail,
} from "@/emails/retreat-cancellation";
import RetreatBookingAdminEmail from "@/emails/retreat-booking-admin";
import RetreatPaymentReceiptEmail from "@/emails/retreat-payment-receipt";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { createSessionRoom, isDailyConfigured } from "@/lib/daily/service";
import {
  buildRetreatInstalmentPlan,
  calculateDepositFromRule,
  resolveRetreatDepositRule,
  getRoomPriceDeposit,
  canExtendPublishedEarlyBirdRate,
  DEFAULT_ONLINE_REFUND_CUTOFF_DAYS,
  calculateRetreatRefund,
  calculateRetreatNonRefundableAmount,
  getEffectiveRetreatRatePricePence,
  getRetreatOptionAvailability,
  quoteRetreatAccommodation,
  type RetreatDepositRuleInput,
  type RetreatPaymentPlan,
  type RetreatType,
} from "@/lib/retreats/pricing";
import { getRetreatImageSrc } from "@/lib/retreats/images";
import { validateBedPreference, getBedPreferenceLabel } from "@/lib/retreats/bed-preference";
import { getRetreatRatePriceSummary } from "@/lib/retreats/presentation";
import { getWorkshopSetupState } from "@/lib/retreats/workshop-setup";
import {
  getAttendeeReadiness,
  getAdminRegistrationRows,
  inviteRetreatBookingAttendees,
} from "@/lib/retreats/registration-service";
import { sendRetreatOperationalEmail } from "@/lib/retreats/notification-service";
import {
  getRetreatExperience,
  getPublishedRetreatExperienceTemplateBySlug,
  getPublishedRetreatExperienceTemplateById,
  listPublishedRetreatExperienceTemplates,
} from "@/lib/retreats/experience-service";
import {
  getDefaultEventKind,
  getLegacyRetreatType,
  getRetreatEventCapabilities,
} from "@/lib/retreats/event-capabilities";
import { getRetreatFormat } from "@/lib/retreats/format-service";
import {
  depositCheckoutExpiry,
  RETREAT_PAYMENT_WINDOW_MS,
  retreatCheckoutExpiry,
} from "@/lib/retreats/payment-window";
import { getBookableRates } from "@/lib/retreats/presentation";
import {
  findBookingReturn,
  processUnappliedRefundUpdated,
  recordBookingReturn,
  returnUnappliedPayment,
  sendPaymentFailedEmail,
  sendReturnEmails,
} from "@/lib/retreats/unapplied-payment";
import type { PaymentReturnedReason } from "@/emails/retreat-payment-returned";

const ACTIVE_RETREAT_BOOKING_STATUSES: RetreatBookingStatus[] = [
  RetreatBookingStatus.deposit_paid,
  RetreatBookingStatus.balance_due,
  RetreatBookingStatus.paid_in_full,
];
const OPEN_RETREAT_CANCELLATION_STATUSES: RetreatCancellationStatus[] = [
  RetreatCancellationStatus.requested,
  RetreatCancellationStatus.approved,
  RetreatCancellationStatus.processing,
  RetreatCancellationStatus.completed,
];
const APPROVABLE_RETREAT_CANCELLATION_STATUSES: RetreatCancellationStatus[] = [
  RetreatCancellationStatus.requested,
  RetreatCancellationStatus.approved,
  RetreatCancellationStatus.failed,
];

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function normalizeText(value: string, max: number) {
  return value.trim().slice(0, max);
}

function parseIsoDate(date: string) {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("INVALID_DATE");
  }
  return parsed;
}

function formatCurrency(pence: number, currency = "GBP") {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
  }).format(pence / 100);
}

function formatDate(value: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(value);
}

function formatDateRange(start: Date, end: Date) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return `${formatter.format(start)} - ${formatter.format(end)}`;
}

// Return a cancelled checkout to the choices that were priced. Personal details stay out of URLs.
function checkoutCancelUrl(
  input: {
    retreatSlug: string;
    retreatDateId: string;
    roomOptionId: string;
    purchaseMode: "self" | "gift";
  },
  selection: { guests: number; beds: string | null; payInFull?: boolean }
) {
  const params = new URLSearchParams({
    date: input.retreatDateId,
    room: input.roomOptionId,
    guests: String(selection.guests),
    ...(selection.beds ? { beds: selection.beds } : {}),
    ...(selection.payInFull ? { pay: "full" } : {}),
    ...(input.purchaseMode === "gift" ? { gift: "1" } : {}),
    checkout: "cancelled",
  });
  return `${getBaseSiteUrl()}/retreats/${input.retreatSlug}/checkout?${params}`;
}

function createBalanceToken() {
  return crypto.randomUUID().replace(/-/g, "");
}

const RETREAT_LIVE_JOIN_LEAD_MS = 30 * 60 * 1000;

export async function ensureRetreatOnlineAccessEntitlement(
  bookingId: string,
  claimedGuest?: { userId: string; email: string },
  transaction?: Prisma.TransactionClient
) {
  const booking = await (transaction ?? db).retreatBooking.findUnique({
    where: { id: bookingId },
    include: {
      retreatDate: true,
      items: {
        where: { itemType: RetreatBookingItemType.addon },
        include: { addon: true },
      },
    },
  });
  if (!booking || booking.retreatDate.retreatType !== "online") return null;
  if (!claimedGuest && !booking.attendeeUserId && !booking.purchaserUserId) return null;

  const userId = claimedGuest?.userId || booking.attendeeUserId || booking.purchaserUserId;
  const email = claimedGuest?.email || booking.attendeeEmail;
  const accessType = booking.retreatDate.replayAccessDurationDays
    ? RetreatOnlineAccessType.live_and_replay
    : RetreatOnlineAccessType.live_only;
  const liveAccessStartsAt = new Date(
    booking.retreatDate.startsAt.getTime() - RETREAT_LIVE_JOIN_LEAD_MS
  );
  const liveAccessEndsAt = retreatRoomExpiresAt(booking.retreatDate.endsAt);
  const grant = async (tx: Prisma.TransactionClient) => {
    await lockRetreatResource(tx, `online-access:${booking.id}:${email}`);
    const existing = await tx.retreatOnlineAccessEntitlement.findFirst({
      where: { bookingId: booking.id, attendeeEmail: email },
      orderBy: { createdAt: "asc" },
    });

    const replay =
      claimedGuest &&
      booking.retreatDate.replayAvailable &&
      booking.retreatDate.replayAccessDurationDays
        ? await tx.replayAsset.findFirst({
            where: {
              retreatDateId: booking.retreatDateId,
              resourceType: "retreat_date",
              status: "ready",
              deletedAt: null,
              deleteAfterAt: { gt: new Date() },
            },
            orderBy: { createdAt: "desc" },
          })
        : null;
    const replayWindow = replay?.deleteAfterAt
      ? {
          replayAvailableAt: new Date(),
          replayExpiresAt: replay.deleteAfterAt,
          replayAccessEnabled: true,
        }
      : {};
    if (replay?.deleteAfterAt && claimedGuest) {
      const key = {
        replayAssetId: replay.id,
        userId: claimedGuest.userId,
        accessType: "participant" as const,
      };
      await tx.replayEntitlement.upsert({
        where: { replayAssetId_userId_accessType: key },
        create: { ...key, startsAt: new Date(), endsAt: replay.deleteAfterAt },
        update: {},
      });
    }
    if (existing) {
      return tx.retreatOnlineAccessEntitlement.update({
        where: { id: existing.id },
        data: {
          userId,
          accessType,
          liveAccessEnabled: true,
          ...replayWindow,
          liveAccessStartsAt,
          liveAccessEndsAt,
        },
      });
    }

    return tx.retreatOnlineAccessEntitlement.create({
      data: {
        bookingId: booking.id,
        retreatDateId: booking.retreatDateId,
        userId,
        attendeeEmail: email,
        accessType,
        liveAccessEnabled: true,
        replayAccessEnabled: false,
        ...replayWindow,
        liveAccessStartsAt,
        liveAccessEndsAt,
      },
    });
  };
  return transaction ? grant(transaction) : db.$transaction(grant);
}

function getDepositAmountPence(totalPricePence: number) {
  if (totalPricePence <= 25000) return totalPricePence;
  return Math.min(totalPricePence, 30000);
}

function getBalanceDueDate(startDate: Date) {
  return new Date(startDate.getTime() - 45 * 86400000);
}

function parseRetreatType(value: string | undefined | null): RetreatType {
  return value === "online" ? "online" : "in_person";
}

function toPrismaJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function getRetreatRefundPolicySnapshot(input: {
  retreatType: RetreatType;
  totalPence: number;
  depositPence: number;
  startsAt: Date;
}) {
  const nonRefundableAmountPence = calculateRetreatNonRefundableAmount({
    retreatType: input.retreatType,
    totalPence: input.totalPence,
    depositPence: input.depositPence,
  });
  const cutoffDays = input.retreatType === "online" ? DEFAULT_ONLINE_REFUND_CUTOFF_DAYS : 56;
  return {
    retreatType: input.retreatType,
    nonRefundableAmountPence,
    refundCutoffDaysBeforeStart: cutoffDays,
    refundCutoffAt: new Date(input.startsAt.getTime() - cutoffDays * 86400000).toISOString(),
  };
}

async function lockRetreatResource(tx: Prisma.TransactionClient, key: string) {
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtext(${key})) IS NULL AS "acquired"
  `;
}

export async function assignRoomUnitAfterPayment(bookingId: string) {
  return db.$transaction(async (tx) => {
    const booking = await tx.retreatBooking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        roomUnitId: true,
        retreatDateId: true,
        roomOptionId: true,
        roomOption: {
          select: { inventoryPoolId: true, inventoryUnitsPerBooking: true, venueRoomGroupId: true },
        },
        items: {
          where: {
            itemType: {
              in: [RetreatBookingItemType.accommodation, RetreatBookingItemType.online_live_place],
            },
          },
          select: { inventoryPoolId: true, quantity: true },
        },
        retreatDate: { select: { eventKind: true } },
      },
    });
    if (!booking || booking.roomUnitId || !booking.roomOptionId) return null;
    if (!getRetreatEventCapabilities(booking.retreatDate.eventKind).requiresAccommodation) {
      return null;
    }

    const inventoryPoolId = booking.roomOption?.inventoryPoolId || null;
    const requestedUnits = Math.max(
      booking.items
        .filter((item) => !inventoryPoolId || item.inventoryPoolId === inventoryPoolId)
        .reduce((sum, item) => sum + item.quantity, 0) ||
        booking.roomOption?.inventoryUnitsPerBooking ||
        1,
      1
    );
    await lockRetreatResource(
      tx,
      inventoryPoolId
        ? `retreat-inventory-pool:${inventoryPoolId}`
        : `retreat-room-option:${booking.roomOptionId}`
    );
    if (inventoryPoolId && booking.roomOption?.venueRoomGroupId) {
      const physical = await getPhysicalPoolInventory(
        tx,
        inventoryPoolId,
        getActiveRoomInventoryBookingWhere(new Date()),
        activeGiftInventoryWhere(new Date())
      );
      const roomUnitId = physical.layout.assignments.get(booking.id);
      if (!physical.layout.valid || !roomUnitId) throw new Error("ROOM_UNIT_UNAVAILABLE");
      await tx.retreatBooking.update({ where: { id: booking.id }, data: { roomUnitId } });
      await tx.retreatRoomUnit.update({
        where: { id: roomUnitId },
        data: {
          status: physical.layout.remaining.get(roomUnitId) === 0 ? "assigned" : "available",
        },
      });
      return roomUnitId;
    }
    const roomUnits = await tx.retreatRoomUnit.findMany({
      where: {
        retreatDateId: booking.retreatDateId,
        ...(inventoryPoolId ? { inventoryPoolId } : { roomOptionId: booking.roomOptionId }),
        status: { not: "unavailable" },
      },
      include: {
        bookings: {
          where: { bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES } },
          select: {
            id: true,
            roomOption: { select: { inventoryUnitsPerBooking: true } },
            items: {
              where: {
                itemType: {
                  in: [
                    RetreatBookingItemType.accommodation,
                    RetreatBookingItemType.online_live_place,
                  ],
                },
              },
              select: { inventoryPoolId: true, quantity: true },
            },
          },
        },
      },
      orderBy: { label: "asc" },
    });
    const getOccupiedUnits = (unit: (typeof roomUnits)[number]) =>
      unit.bookings.reduce(
        (sum, assignedBooking) =>
          sum +
          Math.max(
            assignedBooking.items
              .filter((item) => !inventoryPoolId || item.inventoryPoolId === inventoryPoolId)
              .reduce((itemSum, item) => itemSum + item.quantity, 0) ||
              assignedBooking.roomOption?.inventoryUnitsPerBooking ||
              1,
            1
          ),
        0
      );
    const roomUnit = roomUnits.find(
      (unit) => getOccupiedUnits(unit) + requestedUnits <= unit.capacityUnits
    );
    if (!roomUnit) throw new Error("ROOM_UNIT_UNAVAILABLE");

    const willBeFull = getOccupiedUnits(roomUnit) + requestedUnits >= roomUnit.capacityUnits;
    await tx.retreatBooking.update({
      where: { id: booking.id },
      data: { roomUnitId: roomUnit.id },
    });
    await tx.retreatRoomUnit.update({
      where: { id: roomUnit.id },
      data: { status: willBeFull ? "assigned" : "available" },
    });
    return roomUnit.id;
  });
}

async function releaseRoomUnitForBooking(bookingId: string) {
  return db.$transaction(async (tx) => {
    const booking = await tx.retreatBooking.findUnique({
      where: { id: bookingId },
      select: { id: true, roomUnitId: true },
    });
    if (!booking?.roomUnitId) return;
    await lockRetreatResource(tx, `retreat-room-unit:${booking.roomUnitId}`);
    await tx.retreatBooking.update({
      where: { id: booking.id },
      data: { roomUnitId: null },
    });
    const activeBookings = await tx.retreatBooking.findMany({
      where: {
        roomUnitId: booking.roomUnitId,
        bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES },
      },
      select: {
        roomOption: { select: { inventoryUnitsPerBooking: true } },
        items: {
          where: {
            itemType: {
              in: [RetreatBookingItemType.accommodation, RetreatBookingItemType.online_live_place],
            },
          },
          select: { quantity: true },
        },
      },
    });
    const activeOccupancy = activeBookings.reduce(
      (sum, activeBooking) =>
        sum +
        Math.max(
          activeBooking.items.reduce((itemSum, item) => itemSum + item.quantity, 0) ||
            activeBooking.roomOption?.inventoryUnitsPerBooking ||
            1,
          1
        ),
      0
    );
    await tx.retreatRoomUnit.update({
      where: { id: booking.roomUnitId },
      data: { status: activeOccupancy > 0 ? "assigned" : "available" },
    });
  });
}

async function createGuestAcceptanceEventsForRetreatPurchase(input: {
  requiresPracticalRegistration: boolean;
  purchaserEmail: string;
  surface: string;
  retreatBookingId?: string;
  giftPurchaseId?: string;
  retreatSlug: string;
  retreatDateId: string;
  roomOptionId: string;
  guestCount?: number;
  purchaseMode: "self" | "gift";
}) {
  const acceptanceTypes = getRetreatCheckoutAcceptanceTypes(input);
  const policies = await getCurrentPolicyVersions([...acceptanceTypes]);
  const acceptedAt = new Date();

  await db.guestAcceptanceEvent.createMany({
    data: acceptanceTypes.map((type, index) => ({
      purchaserEmail: input.purchaserEmail,
      type,
      policyVersionId: policies[index]?.id,
      version: policies[index]?.version || "",
      acceptanceSurface: input.surface,
      acceptedAt,
      metadataJson: {
        purchaseMode: input.purchaseMode,
        retreatSlug: input.retreatSlug,
        retreatDateId: input.retreatDateId,
        roomOptionId: input.roomOptionId,
      },
      retreatBookingId: input.retreatBookingId,
      giftPurchaseId: input.giftPurchaseId,
    })),
  });
}

async function getOrCreateStripeCustomer(input: { userId: string; email: string; name: string }) {
  const existing = await db.user.findUnique({
    where: { id: input.userId },
    select: { stripeCustomerId: true },
  });
  if (!existing) throw new Error("USER_NOT_FOUND");
  if (existing.stripeCustomerId) return existing.stripeCustomerId;

  const stripe = getStripeClient();
  const customer = await stripe.customers.create({
    email: input.email,
    name: input.name,
    metadata: { userId: input.userId },
  });

  await db.user.update({
    where: { id: input.userId },
    data: { stripeCustomerId: customer.id },
  });

  return customer.id;
}

async function getRetreatAndInstance(slug: string, externalDateId: string) {
  const retreat = await getRetreatBySlugCombined(slug);
  if (!retreat) throw new Error("RETREAT_NOT_FOUND");
  const instance = retreat.dates.find((date) => date.id === externalDateId);
  if (!instance) throw new Error("RETREAT_DATE_NOT_FOUND");
  return { retreat, instance };
}

function getActiveRoomInventoryBookingWhere(now: Date): Prisma.RetreatBookingWhereInput {
  return {
    OR: [
      { bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES } },
      {
        bookingStatus: RetreatBookingStatus.pending,
        createdAt: { gt: new Date(now.getTime() - RETREAT_PAYMENT_WINDOW_MS) },
      },
    ],
  };
}

const activeGiftInventoryWhere = (now: Date): Prisma.GiftPurchaseWhereInput => ({
  OR: [
    { status: GiftPurchaseStatus.purchased },
    {
      status: GiftPurchaseStatus.pending_payment,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
  ],
});

async function getRoomAvailability(roomOptionId: string) {
  const now = new Date();
  const activeBookingWhere = getActiveRoomInventoryBookingWhere(now);
  const giftWhere = activeGiftInventoryWhere(now);
  const option = await db.retreatRoomOption.findUnique({
    where: { id: roomOptionId },
    include: { inventoryPool: true },
  });
  if (!option) throw new Error("ROOM_OPTION_NOT_FOUND");

  const [optionBookingCount, optionGiftCount] = await Promise.all([
    db.retreatBooking.count({
      where: {
        roomOptionId,
        ...activeBookingWhere,
      },
    }),
    db.giftPurchase.count({
      where: {
        retreatRoomOptionId: roomOptionId,
        ...giftWhere,
      },
    }),
  ]);
  const optionAvailability = getRetreatOptionAvailability({
    optionCapacity: option.capacity,
    reservedOptionBookings: optionBookingCount + optionGiftCount,
  });
  if (!option.inventoryPoolId || !option.inventoryPool) return optionAvailability;

  const [bookingItems, legacyBookings, gifts] = await Promise.all([
    db.retreatBookingItem.aggregate({
      where: {
        inventoryPoolId: option.inventoryPoolId,
        itemType: {
          in: [RetreatBookingItemType.accommodation, RetreatBookingItemType.online_live_place],
        },
        booking: activeBookingWhere,
      },
      _sum: { quantity: true },
    }),
    db.retreatBooking.findMany({
      where: {
        roomOption: { inventoryPoolId: option.inventoryPoolId },
        ...activeBookingWhere,
        items: {
          none: {
            itemType: {
              in: [RetreatBookingItemType.accommodation, RetreatBookingItemType.online_live_place],
            },
          },
        },
      },
      select: { roomOption: { select: { inventoryUnitsPerBooking: true } } },
    }),
    db.giftPurchase.findMany({
      where: {
        retreatRoomOption: { inventoryPoolId: option.inventoryPoolId },
        ...giftWhere,
      },
      select: { retreatRoomOption: { select: { inventoryUnitsPerBooking: true } } },
    }),
  ]);
  const reservedPoolUnits =
    (bookingItems._sum.quantity || 0) +
    legacyBookings.reduce(
      (sum, booking) => sum + (booking.roomOption?.inventoryUnitsPerBooking || 1),
      0
    ) +
    gifts.reduce((sum, gift) => sum + (gift.retreatRoomOption?.inventoryUnitsPerBooking || 1), 0);
  const pooled = getRetreatOptionAvailability({
    optionCapacity: option.capacity,
    reservedOptionBookings: optionBookingCount + optionGiftCount,
    poolTotalUnits: option.inventoryPool.totalQuantity,
    reservedPoolUnits,
    inventoryUnitsPerBooking: option.inventoryUnitsPerBooking,
  });
  if (!option.venueRoomGroupId) return pooled;
  const physical = await getPhysicalPoolInventory(
    db,
    option.inventoryPoolId,
    activeBookingWhere,
    giftWhere
  );
  return Math.min(
    pooled,
    physical.available(option.bookingUnit === "whole_room", option.inventoryUnitsPerBooking)
  );
}

async function assertRetreatSelectionUnchanged(
  tx: Prisma.TransactionClient,
  date: { id: string; updatedAt: Date },
  room: { id: string; updatedAt: Date }
) {
  const [currentDate, currentRoom] = await Promise.all([
    tx.retreatDate.findUnique({ where: { id: date.id }, select: { updatedAt: true } }),
    tx.retreatRoomOption.findUnique({
      where: { id: room.id },
      select: { updatedAt: true, active: true },
    }),
  ]);
  if (
    !currentDate ||
    !currentRoom?.active ||
    currentDate.updatedAt.getTime() !== date.updatedAt.getTime() ||
    currentRoom.updatedAt.getTime() !== room.updatedAt.getTime()
  )
    throw new Error("ROOM_OPTION_UNAVAILABLE");
}

async function assertRoomInventoryAvailableForUpdate(
  tx: Prisma.TransactionClient,
  roomOptionId: string,
  requestedBookings: number
) {
  const now = new Date();
  const activeBookingWhere = getActiveRoomInventoryBookingWhere(now);
  const giftWhere = activeGiftInventoryWhere(now);
  const option = await tx.retreatRoomOption.findUnique({
    where: { id: roomOptionId },
    include: { inventoryPool: true },
  });
  if (!option) throw new Error("ROOM_OPTION_NOT_FOUND");
  await lockRetreatResource(
    tx,
    option.inventoryPoolId
      ? `retreat-inventory-pool:${option.inventoryPoolId}`
      : `retreat-room-option:${roomOptionId}`
  );

  const [optionBookingCount, optionGiftCount] = await Promise.all([
    tx.retreatBooking.count({
      where: {
        roomOptionId,
        ...activeBookingWhere,
      },
    }),
    tx.giftPurchase.count({
      where: {
        retreatRoomOptionId: roomOptionId,
        ...giftWhere,
      },
    }),
  ]);
  if (optionBookingCount + optionGiftCount + requestedBookings > option.capacity) {
    throw new Error("ROOM_OPTION_UNAVAILABLE");
  }
  if (!option.inventoryPoolId || !option.inventoryPool) return;

  const [bookingItems, legacyBookings, gifts] = await Promise.all([
    tx.retreatBookingItem.aggregate({
      where: {
        inventoryPoolId: option.inventoryPoolId,
        itemType: {
          in: [RetreatBookingItemType.accommodation, RetreatBookingItemType.online_live_place],
        },
        booking: activeBookingWhere,
      },
      _sum: { quantity: true },
    }),
    tx.retreatBooking.findMany({
      where: {
        roomOption: { inventoryPoolId: option.inventoryPoolId },
        ...activeBookingWhere,
        items: {
          none: {
            itemType: {
              in: [RetreatBookingItemType.accommodation, RetreatBookingItemType.online_live_place],
            },
          },
        },
      },
      select: { roomOption: { select: { inventoryUnitsPerBooking: true } } },
    }),
    tx.giftPurchase.findMany({
      where: {
        retreatRoomOption: { inventoryPoolId: option.inventoryPoolId },
        ...giftWhere,
      },
      select: { retreatRoomOption: { select: { inventoryUnitsPerBooking: true } } },
    }),
  ]);
  const reservedPoolUnits =
    (bookingItems._sum.quantity || 0) +
    legacyBookings.reduce(
      (sum, booking) => sum + (booking.roomOption?.inventoryUnitsPerBooking || 1),
      0
    ) +
    gifts.reduce((sum, gift) => sum + (gift.retreatRoomOption?.inventoryUnitsPerBooking || 1), 0);
  const requestedPoolUnits =
    Math.max(Math.trunc(requestedBookings), 1) * Math.max(option.inventoryUnitsPerBooking, 1);
  if (reservedPoolUnits + requestedPoolUnits > option.inventoryPool.totalQuantity) {
    throw new Error("ROOM_OPTION_UNAVAILABLE");
  }
  if (option.venueRoomGroupId) {
    const physical = await getPhysicalPoolInventory(
      tx,
      option.inventoryPoolId,
      activeBookingWhere,
      giftWhere
    );
    if (
      physical.available(option.bookingUnit === "whole_room", option.inventoryUnitsPerBooking) <
      requestedBookings
    )
      throw new Error("ROOM_OPTION_UNAVAILABLE");
  }
}

async function assertAddonInventoryAvailableForUpdate(
  tx: Prisma.TransactionClient,
  addonId: string,
  requestedQuantity: number,
  totalQuantity: number | null
) {
  if (totalQuantity === null) return;
  await lockRetreatResource(tx, `retreat-addon:${addonId}`);
  const now = new Date();
  const reserved = await tx.retreatBookingItem.aggregate({
    where: {
      addonId,
      booking: {
        OR: [
          { bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES } },
          {
            bookingStatus: RetreatBookingStatus.pending,
            createdAt: { gt: new Date(now.getTime() - RETREAT_PAYMENT_WINDOW_MS) },
          },
        ],
      },
    },
    _sum: { quantity: true },
  });
  if ((reserved._sum.quantity || 0) + requestedQuantity > totalQuantity) {
    throw new Error("RETREAT_ADDON_UNAVAILABLE");
  }
}

async function assertRetreatCapacityAvailableForUpdate(
  tx: Prisma.TransactionClient,
  retreatDateId: string,
  requestedGuests: number,
  capacity: number
) {
  await lockRetreatResource(tx, `retreat-date:${retreatDateId}`);
  const now = new Date();
  const [bookings, gifts] = await Promise.all([
    tx.retreatBooking.aggregate({
      where: {
        retreatDateId,
        OR: [
          { bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES } },
          {
            bookingStatus: RetreatBookingStatus.pending,
            createdAt: { gt: new Date(now.getTime() - RETREAT_PAYMENT_WINDOW_MS) },
          },
        ],
      },
      _sum: { attendeeCount: true },
    }),
    tx.giftPurchase.aggregate({
      where: {
        retreatDateId,
        OR: [
          { status: GiftPurchaseStatus.purchased },
          {
            status: GiftPurchaseStatus.pending_payment,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        ],
      },
      _sum: { retreatGuestCount: true },
    }),
  ]);
  const reservedGuests = (bookings._sum.attendeeCount || 0) + (gifts._sum.retreatGuestCount || 0);
  if (reservedGuests + Math.max(requestedGuests, 1) > capacity) {
    throw new Error("RETREAT_CAPACITY_UNAVAILABLE");
  }
}

const AVAILABILITY_ERRORS = [
  "RETREAT_CAPACITY_UNAVAILABLE",
  "ROOM_OPTION_UNAVAILABLE",
  "ROOM_OPTION_NOT_FOUND",
  "RETREAT_ADDON_UNAVAILABLE",
];

/**
 * Whether a place can still be given to someone whose hold has ended. Takes the same locks as a new
 * checkout, so two people cannot be given the last place. The lapsed hold must not count itself.
 */
export async function isLapsedRetreatPlaceFree(
  tx: Prisma.TransactionClient,
  input: {
    retreatDate: { id: string; capacity: number };
    guestCount: number;
    roomOptionId: string | null;
    bookings: number;
    addons?: Array<{ addonId: string; quantity: number }>;
  }
) {
  try {
    await assertRetreatCapacityAvailableForUpdate(
      tx,
      input.retreatDate.id,
      input.guestCount,
      input.retreatDate.capacity
    );
    if (input.roomOptionId)
      await assertRoomInventoryAvailableForUpdate(tx, input.roomOptionId, input.bookings);
    for (const { addonId, quantity } of input.addons ?? []) {
      const addon = await tx.retreatAddon.findUnique({
        where: { id: addonId },
        select: { inventoryPool: { select: { totalQuantity: true } } },
      });
      await assertAddonInventoryAvailableForUpdate(
        tx,
        addonId,
        quantity,
        addon?.inventoryPool?.totalQuantity ?? null
      );
    }
    return true;
  } catch (error) {
    if (error instanceof Error && AVAILABILITY_ERRORS.includes(error.message)) return false;
    throw error;
  }
}

/** Money returned from the booking itself, not payments that were never applied to it. */
const bookingRefunds = {
  status: RetreatRefundStatus.succeeded,
  cancellationRequestId: { not: null },
} satisfies Prisma.RetreatRefundWhereInput;

export const lockRetreatDate = (tx: Prisma.TransactionClient, retreatDateId: string) =>
  lockRetreatResource(tx, `retreat-date:${retreatDateId}`);

type OperationalRetreatDate = Prisma.RetreatDateGetPayload<{
  include: {
    roomOptions: { include: { ratePlans: true; inventoryPool: true; venueRoomGroup: true } };
    bookings: { include: { items: true } };
    depositRules: true;
    addons: { include: { inventoryPool: true } };
    giftPurchases: true;
    venueProfile: true;
  };
}>;

function mapOperationalAddon(addon: OperationalRetreatDate["addons"][number], reserved: number) {
  return {
    id: addon.id,
    name: addon.name,
    description: addon.description || undefined,
    pricePence: addon.pricePence,
    currency: addon.currency,
    availableQuantity: addon.inventoryPool
      ? Math.max(addon.inventoryPool.totalQuantity - reserved, 0)
      : null,
    requiresTimeSlot: addon.requiresTimeSlot,
  };
}

function toPublicRoomType(value: string): RetreatRoomOptionContent["type"] {
  if (
    value === "shared_twin" ||
    value === "single" ||
    value === "shared_private" ||
    value === "private" ||
    value === "virtual" ||
    value === "ticket"
  ) {
    return value;
  }
  return "shared_twin";
}

function mapOperationalRoomOption(
  roomOption: OperationalRetreatDate["roomOptions"][number],
  reservedBookings: number,
  reservedPoolUnits: number
): RetreatRoomOptionContent {
  const ratePlans = roomOption.ratePlans
    .filter((ratePlan) => ratePlan.active)
    .sort((a, b) => a.guestCount - b.guestCount)
    .map((ratePlan) => ({
      id: ratePlan.id,
      guestCount: ratePlan.guestCount,
      totalPricePence: ratePlan.totalPricePence,
      earlyBirdPricePence: ratePlan.earlyBirdPricePence ?? undefined,
      earlyBirdEndsAt: ratePlan.earlyBirdEndsAt?.toISOString(),
      currency: ratePlan.currency,
    }));
  const allowedGuestCounts = Array.isArray(roomOption.allowedGuestCountsJson)
    ? roomOption.allowedGuestCountsJson.filter(
        (count): count is number => typeof count === "number"
      )
    : ratePlans.map((ratePlan) => ratePlan.guestCount);
  return {
    id: roomOption.externalRoomOptionId,
    label: roomOption.label,
    description: roomOption.description || "",
    type: toPublicRoomType(roomOption.roomType),
    bookingUnit: roomOption.bookingUnit,
    bedSetup: roomOption.venueRoomGroup?.bedSetup,
    bathroomType:
      roomOption.venueRoomGroup?.bathroomType === "private"
        ? "private"
        : roomOption.venueRoomGroup?.bathroomType === "shared"
          ? "shared"
          : null,
    inventoryUnitsPerBooking: roomOption.inventoryUnitsPerBooking,
    guestsIncluded: roomOption.guestsIncluded,
    guestCountPerUnit: roomOption.guestCountPerUnit ?? undefined,
    allowedGuestCounts,
    capacity: roomOption.capacity,
    availableSpots: getRetreatOptionAvailability({
      optionCapacity: roomOption.capacity,
      reservedOptionBookings: reservedBookings,
      poolTotalUnits: roomOption.inventoryPool?.totalQuantity,
      reservedPoolUnits,
      inventoryUnitsPerBooking: roomOption.inventoryUnitsPerBooking,
    }),
    normalPricePence: ratePlans[0]?.totalPricePence ?? roomOption.pricePence,
    ratePlans,
    pricePerPersonPence: roomOption.pricePerPersonPence ?? undefined,
    roomCount: roomOption.roomCount || undefined,
    depositPence: roomOption.depositAmountPence ?? undefined,
    isWaitlistOnly: roomOption.isWaitlistOnly,
  };
}

function getSoonestEarlyBirdEndsAt(dates: OperationalRetreatDate[]) {
  const endings = dates
    .flatMap((date) =>
      date.roomOptions.flatMap((roomOption) =>
        roomOption.ratePlans
          .filter(
            (ratePlan) =>
              ratePlan.active &&
              typeof ratePlan.earlyBirdPricePence === "number" &&
              ratePlan.earlyBirdPricePence < ratePlan.totalPricePence &&
              ratePlan.earlyBirdEndsAt &&
              ratePlan.earlyBirdEndsAt.getTime() > Date.now()
          )
          .map((ratePlan) => ratePlan.earlyBirdEndsAt)
      )
    )
    .filter((date): date is Date => Boolean(date))
    .sort((a, b) => a.getTime() - b.getTime());
  return endings[0] || null;
}

async function mapOperationalDate(
  date: OperationalRetreatDate
): Promise<RetreatCombinedContent["dates"][number]> {
  const reservedRoomBookings = new Map<string, number>();
  const reservedPoolUnits = new Map<string, number>();
  const reservedAddonUnits = new Map<string, number>();

  for (const booking of date.bookings) {
    if (booking.roomOptionId) {
      reservedRoomBookings.set(
        booking.roomOptionId,
        (reservedRoomBookings.get(booking.roomOptionId) || 0) + 1
      );
    }
    const inventoryItems = booking.items.filter(
      (item) =>
        item.itemType === RetreatBookingItemType.accommodation ||
        item.itemType === RetreatBookingItemType.online_live_place
    );
    if (inventoryItems.length > 0) {
      for (const item of inventoryItems) {
        if (!item.roomOptionId) continue;
        if (item.inventoryPoolId) {
          reservedPoolUnits.set(
            item.inventoryPoolId,
            (reservedPoolUnits.get(item.inventoryPoolId) || 0) + item.quantity
          );
        }
      }
    } else if (booking.roomOptionId) {
      const option = date.roomOptions.find((candidate) => candidate.id === booking.roomOptionId);
      if (option?.inventoryPoolId) {
        reservedPoolUnits.set(
          option.inventoryPoolId,
          (reservedPoolUnits.get(option.inventoryPoolId) || 0) + option.inventoryUnitsPerBooking
        );
      }
    }

    for (const item of booking.items) {
      if (!item.addonId) continue;
      reservedAddonUnits.set(
        item.addonId,
        (reservedAddonUnits.get(item.addonId) || 0) + item.quantity
      );
    }
  }

  for (const gift of date.giftPurchases) {
    if (!gift.retreatRoomOptionId) continue;
    const option = date.roomOptions.find((candidate) => candidate.id === gift.retreatRoomOptionId);
    reservedRoomBookings.set(
      gift.retreatRoomOptionId,
      (reservedRoomBookings.get(gift.retreatRoomOptionId) || 0) + 1
    );
    if (option?.inventoryPoolId) {
      reservedPoolUnits.set(
        option.inventoryPoolId,
        (reservedPoolUnits.get(option.inventoryPoolId) || 0) + option.inventoryUnitsPerBooking
      );
    }
  }

  const activeDepositRule = date.depositRules.find((rule) => rule.active);
  const terms =
    activeDepositRule?.depositType === "percentage"
      ? stirlingTerms(
          date,
          activeDepositRule.depositPercentageBasisPoints ?? undefined,
          programmeNow()
        )
      : undefined;
  const roomOptions = await Promise.all(
    date.roomOptions.map(async (roomOption) => {
      const mapped = mapOperationalRoomOption(
        roomOption,
        reservedRoomBookings.get(roomOption.id) || 0,
        roomOption.inventoryPoolId ? reservedPoolUnits.get(roomOption.inventoryPoolId) || 0 : 0
      );
      if (roomOption.venueRoomGroupId && roomOption.inventoryPoolId) {
        const physical = await getPhysicalPoolInventory(
          db,
          roomOption.inventoryPoolId,
          getActiveRoomInventoryBookingWhere(new Date()),
          activeGiftInventoryWhere(new Date())
        );
        mapped.availableSpots = Math.min(
          mapped.availableSpots,
          physical.available(
            roomOption.bookingUnit === "whole_room",
            roomOption.inventoryUnitsPerBooking
          )
        );
        if (roomOption.bookingUnit === "bed_space" && physical.layout.valid) {
          mapped.sharedBedsInOccupiedRooms = physical.rooms.reduce((total, room) => {
            const remaining = physical.layout.remaining.get(room.id) || 0;
            return total + (remaining > 0 && remaining < room.capacityUnits ? remaining : 0);
          }, 0);
        }
      }
      const depositRule: RetreatDepositRuleInput = terms?.fullPaymentOnly
        ? { depositType: "full_payment" }
        : resolveRetreatDepositRule(activeDepositRule, mapped);
      return {
        ...mapped,
        depositRule,
        depositPence: calculateDepositFromRule(mapped.normalPricePence, depositRule),
      };
    })
  );
  const addons = date.addons
    .filter((addon) => addon.active)
    .map((addon) => mapOperationalAddon(addon, reservedAddonUnits.get(addon.id) || 0));
  const bookedSpaces =
    date.bookings.reduce(
      (sum, booking) => sum + Math.max(booking.attendeeCount || booking.guestsIncluded || 1, 1),
      0
    ) + date.giftPurchases.reduce((sum, gift) => sum + Math.max(gift.retreatGuestCount || 1, 1), 0);
  const availableSpaces = Math.max(date.capacity - bookedSpaces, 0);
  const bookingOpen = date.status === "open";
  // A room can be free when the event itself is closed, full or has too few places left for it.
  for (const room of roomOptions)
    if (!getBookableRates({ bookingOpen, availableSpaces, eventKind: date.eventKind }, room).length)
      room.availableSpots = 0;
  const paymentPolicy =
    terms?.fullPaymentOnly || activeDepositRule?.depositType === RetreatDepositType.full_payment
      ? "full_payment"
      : "deposit";

  return {
    id: date.externalDateId,
    bookingOpen,
    eventKind: date.eventKind,
    isRecorded: date.isRecorded,
    retreatType: parseRetreatType(date.retreatType),
    timezone: date.timezone,
    location: date.retreatLocationSnapshot,
    venueId: date.venueProfile?.contentfulVenueId,
    venueSlug: date.venueProfile?.venueSlug,
    venueName: date.venueProfile?.name,
    startDate: date.startsAt.toISOString(),
    endDate: date.endsAt.toISOString(),
    availableSpaces,
    totalSpaces: date.capacity,
    roomOptions,
    addons,
    paymentPlan: undefined,
    paymentPolicy,
    balanceDueAt: (terms?.balanceDueAt ?? date.balanceDueAt)?.toISOString() || null,
    payInFullDiscountEnabled: date.payInFullDiscountEnabled,
    refundNotes: terms?.notice,
    paymentCopy: stirlingPaymentCopy(terms),
    onlineJoiningNotes: undefined,
    instructorProfileSlugs: undefined,
  };
}

function getTemplateVenue(
  template: RetreatTemplateContent,
  venues: RetreatVenueContent[]
): RetreatVenueContent | undefined {
  return venues.find(
    (venue) =>
      (template.venueId && venue.id === template.venueId) ||
      (template.venueSlug && venue.slug === template.venueSlug)
  );
}

async function buildOperationalRetreatFromTemplate(input: {
  template: RetreatTemplateContent;
  dates: OperationalRetreatDate[];
  venues: RetreatVenueContent[];
}): Promise<RetreatCombinedContent | null> {
  const baseMappedDates = await Promise.all(
    [...input.dates]
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map(mapOperationalDate)
  );
  if (baseMappedDates.length === 0) return null;
  const mappedDates = baseMappedDates.map((date) => {
    const dateVenue = input.venues.find(
      (candidate) =>
        (date.venueId && candidate.id === date.venueId) ||
        (date.venueSlug && candidate.slug === date.venueSlug)
    );
    return {
      ...date,
      location: dateVenue?.displayLocation || dateVenue?.name || date.location,
      venueName: dateVenue?.name || date.venueName,
      venue: dateVenue,
    };
  });

  const firstDate = input.dates.reduce((earliest, date) =>
    date.startsAt < earliest.startsAt ? date : earliest
  );
  const earlyBirdEndsAt = getSoonestEarlyBirdEndsAt(input.dates);
  const venue = getTemplateVenue(input.template, input.venues);
  const dateVenue = input.venues.find(
    (candidate) =>
      candidate.id === firstDate.venueProfile?.contentfulVenueId ||
      candidate.slug === firstDate.venueProfile?.venueSlug
  );
  const resolvedVenue = venue || dateVenue;
  if (input.template.schedule.length === 0 && !input.template.scheduleMarkdown?.trim()) {
    throw new Error(
      `CONTENTFUL_CONTENT_MISSING: retreatTemplate "${input.template.slug}" is missing its schedule`
    );
  }
  if (input.template.deliveryMode === "in_person" && !resolvedVenue) {
    throw new Error(
      `CONTENTFUL_CONTENT_MISSING: retreatTemplate "${input.template.slug}" is missing its venue`
    );
  }

  return {
    id: input.template.id,
    slug: input.template.slug,
    title: input.template.title,
    subtitle: input.template.subtitle,
    location:
      resolvedVenue?.displayLocation ||
      resolvedVenue?.name ||
      firstDate.retreatLocationSnapshot ||
      "Location to be confirmed",
    imageUrl: getRetreatImageSrc({
      imageUrl: input.template.imageUrl,
      retreatType: mappedDates[0]?.retreatType || null,
    }),
    gallery: input.template.gallery,
    eventPage: input.template.eventPage,
    testimonialIds: input.template.testimonialIds,
    shortDescription: input.template.shortDescription,
    fullDescription: input.template.fullDescription,
    atmosphereDescription: input.template.atmosphereDescription,
    dates: mappedDates,
    earlyBirdPrice: firstDate.pricePence / 100,
    earlyBirdDeadline:
      earlyBirdEndsAt?.toISOString() ||
      firstDate.bookingClosesAt?.toISOString() ||
      firstDate.balanceDueAt?.toISOString() ||
      firstDate.startsAt.toISOString(),
    normalPrice: firstDate.pricePence / 100,
    currency: firstDate.currency,
    included: input.template.included,
    notIncluded: input.template.notIncluded,
    schedule: input.template.schedule,
    scheduleMarkdown: input.template.scheduleMarkdown,
    accommodation: input.template.accommodationDescription || "",
    suitableFor: input.template.suitableFor,
    experienceType: input.template.experienceType,
    deliveryMode: input.template.deliveryMode,
    durationLabel: input.template.durationLabel,
    audienceDescription: input.template.audienceDescription,
    experienceLevel: input.template.experienceLevel,
    foodAndDrinkDescription: input.template.foodAndDrinkDescription,
    whatToBring: input.template.whatToBring,
    seoTitle: input.template.seoTitle,
    seoDescription: input.template.seoDescription,
    imageAlt: input.template.imageAlt,
    imageFocalPoint: input.template.imageFocalPoint,
    imageCrops: input.template.imageCrops,
    venueId: resolvedVenue?.id,
    venueSlug: resolvedVenue?.slug,
    venueName: resolvedVenue?.name,
    venue: resolvedVenue,
  };
}

async function getBookableOperationalDates(slug?: string): Promise<OperationalRetreatDate[]> {
  const now = new Date();
  const activeBookingWhere: Prisma.RetreatBookingWhereInput = {
    OR: [
      { bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES } },
      {
        bookingStatus: RetreatBookingStatus.pending,
        createdAt: { gt: new Date(now.getTime() - RETREAT_PAYMENT_WINDOW_MS) },
      },
    ],
  };
  return db.retreatDate.findMany({
    where: {
      ...(slug
        ? { OR: [{ experience: { slug } }, { experienceId: null, retreatSlug: slug }] }
        : {}),
      status: { in: ["open", "sold_out"] },
      endsAt: { gte: now },
      AND: [
        { OR: [{ bookingOpensAt: null }, { bookingOpensAt: { lte: now } }] },
        { OR: [{ bookingClosesAt: null }, { bookingClosesAt: { gt: now } }] },
      ],
    },
    include: {
      roomOptions: {
        where: { active: true },
        include: {
          ratePlans: { where: { active: true }, orderBy: { guestCount: "asc" } },
          inventoryPool: true,
          venueRoomGroup: true,
        },
        orderBy: { displayOrder: "asc" },
      },
      bookings: {
        where: activeBookingWhere,
        include: { items: true },
      },
      depositRules: {
        where: { active: true },
        orderBy: { createdAt: "desc" },
      },
      addons: {
        where: { active: true },
        include: { inventoryPool: true },
        orderBy: { createdAt: "asc" },
      },
      giftPurchases: {
        where: {
          OR: [
            { status: GiftPurchaseStatus.purchased },
            {
              status: GiftPurchaseStatus.pending_payment,
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
          ],
        },
      },
      venueProfile: true,
    },
    orderBy: { startsAt: "asc" },
  });
}

export async function syncRetreatDateFromContent(slug: string, externalDateId: string) {
  const { retreat, instance } = await getRetreatAndInstance(slug, externalDateId);
  const startsAt = parseIsoDate(instance.startDate);
  const endsAt = parseIsoDate(instance.endDate);
  const retreatType = parseRetreatType(instance.retreatType);
  const earlyBirdEndsAt = parseIsoDate(retreat.earlyBirdDeadline);
  const basePricePence = retreat.normalPrice * 100;
  const depositAmountPence = getDepositAmountPence(basePricePence);
  const balanceDueAt = getBalanceDueDate(startsAt);
  const refundPolicySnapshot = getRetreatRefundPolicySnapshot({
    retreatType,
    totalPence: basePricePence,
    depositPence: depositAmountPence,
    startsAt,
  });

  const retreatDate = await db.retreatDate.upsert({
    where: { externalDateId },
    create: {
      externalDateId,
      retreatSlug: retreat.slug,
      retreatTitleSnapshot: retreat.title,
      retreatLocationSnapshot: retreat.location,
      retreatType,
      timezone: instance.timezone || "Europe/London",
      startsAt,
      endsAt,
      capacity: instance.totalSpaces,
      status: instance.availableSpaces > 0 ? "open" : "sold_out",
      currency: retreat.currency,
      pricePence: basePricePence,
      depositAmountPence,
      singleRoomSupplementPence: 0,
      balanceDueAt,
      paymentPlanSnapshotJson: toPrismaJson(instance.paymentPlan),
      refundPolicySnapshotJson: toPrismaJson(refundPolicySnapshot),
      payInFullDiscountEnabled: instance.payInFullDiscountEnabled !== false,
    },
    update: {
      retreatSlug: retreat.slug,
      retreatTitleSnapshot: retreat.title,
      retreatLocationSnapshot: retreat.location,
      retreatType,
      timezone: instance.timezone || "Europe/London",
      startsAt,
      endsAt,
      capacity: instance.totalSpaces,
      status: instance.availableSpaces > 0 ? "open" : "sold_out",
      currency: retreat.currency,
      pricePence: basePricePence,
      depositAmountPence,
      singleRoomSupplementPence: 0,
      balanceDueAt,
      paymentPlanSnapshotJson: toPrismaJson(instance.paymentPlan),
      refundPolicySnapshotJson: toPrismaJson(refundPolicySnapshot),
      payInFullDiscountEnabled: instance.payInFullDiscountEnabled !== false,
    },
  });

  for (const roomOption of instance.roomOptions) {
    const roomPricePence = roomOption.normalPricePence;
    const roomDepositPence = roomOption.depositPence ?? getDepositAmountPence(roomPricePence);
    const syncedRoomOption = await db.retreatRoomOption.upsert({
      where: {
        retreatDateId_externalRoomOptionId: {
          retreatDateId: retreatDate.id,
          externalRoomOptionId: roomOption.id,
        },
      },
      create: {
        retreatDateId: retreatDate.id,
        externalRoomOptionId: roomOption.id,
        label: roomOption.label,
        description: roomOption.description,
        roomType: roomOption.type,
        bookingUnit:
          roomOption.bookingUnit === "whole_room"
            ? RetreatBookingUnit.whole_room
            : roomOption.bookingUnit === "online_live_place"
              ? RetreatBookingUnit.online_live_place
              : RetreatBookingUnit.bed_space,
        inventoryUnitsPerBooking: roomOption.inventoryUnitsPerBooking ?? 1,
        guestsIncluded: roomOption.guestsIncluded,
        guestCountPerUnit: roomOption.guestCountPerUnit ?? null,
        physicalRoomCount: undefined,
        bedsPerPhysicalRoom: undefined,
        allowedGuestCountsJson: toPrismaJson(roomOption.allowedGuestCounts),
        capacity: roomOption.capacity,
        availableSpots: roomOption.availableSpots,
        pricePence: roomPricePence,
        pricePerPersonPence: roomOption.pricePerPersonPence,
        roomCount: roomOption.roomCount || 0,
        depositAmountPence: roomDepositPence,
        isWaitlistOnly: roomOption.isWaitlistOnly === true,
      },
      update: {
        label: roomOption.label,
        description: roomOption.description,
        roomType: roomOption.type,
        bookingUnit:
          roomOption.bookingUnit === "whole_room"
            ? RetreatBookingUnit.whole_room
            : roomOption.bookingUnit === "online_live_place"
              ? RetreatBookingUnit.online_live_place
              : RetreatBookingUnit.bed_space,
        inventoryUnitsPerBooking: roomOption.inventoryUnitsPerBooking ?? 1,
        guestsIncluded: roomOption.guestsIncluded,
        guestCountPerUnit: roomOption.guestCountPerUnit ?? null,
        allowedGuestCountsJson: toPrismaJson(roomOption.allowedGuestCounts),
        capacity: roomOption.capacity,
        availableSpots: roomOption.availableSpots,
        pricePence: roomPricePence,
        pricePerPersonPence: roomOption.pricePerPersonPence,
        roomCount: roomOption.roomCount || 0,
        depositAmountPence: roomDepositPence,
        isWaitlistOnly: roomOption.isWaitlistOnly === true,
      },
    });

    const roomRatePlans =
      roomOption.ratePlans && roomOption.ratePlans.length > 0
        ? roomOption.ratePlans
        : [
            {
              id: `${roomOption.id}-1`,
              guestCount: roomOption.guestsIncluded,
              totalPricePence: roomOption.normalPricePence,
              earlyBirdPricePence: roomOption.earlyBirdPricePence,
              earlyBirdEndsAt: retreat.earlyBirdDeadline,
              currency: retreat.currency,
            },
          ];

    for (const ratePlan of roomRatePlans) {
      await db.retreatRatePlan.upsert({
        where: {
          roomOptionId_guestCount: {
            roomOptionId: syncedRoomOption.id,
            guestCount: ratePlan.guestCount,
          },
        },
        create: {
          id: ratePlan.id ? `sync_${retreat.slug}_${instance.id}_${ratePlan.id}` : undefined,
          roomOptionId: syncedRoomOption.id,
          guestCount: ratePlan.guestCount,
          totalPricePence: ratePlan.totalPricePence,
          earlyBirdPricePence:
            typeof ratePlan.earlyBirdPricePence === "number" ? ratePlan.earlyBirdPricePence : null,
          earlyBirdEndsAt:
            typeof ratePlan.earlyBirdPricePence === "number"
              ? ratePlan.earlyBirdEndsAt
                ? parseIsoDate(ratePlan.earlyBirdEndsAt)
                : earlyBirdEndsAt
              : null,
          currency: ratePlan.currency || retreat.currency,
        },
        update: {
          totalPricePence: ratePlan.totalPricePence,
          earlyBirdPricePence:
            typeof ratePlan.earlyBirdPricePence === "number" ? ratePlan.earlyBirdPricePence : null,
          earlyBirdEndsAt:
            typeof ratePlan.earlyBirdPricePence === "number"
              ? ratePlan.earlyBirdEndsAt
                ? parseIsoDate(ratePlan.earlyBirdEndsAt)
                : earlyBirdEndsAt
              : null,
          currency: ratePlan.currency || retreat.currency,
          active: true,
        },
      });
    }

    if (retreatType === "in_person" && roomOption.roomCount && roomOption.roomCount > 0) {
      for (let index = 1; index <= roomOption.roomCount; index += 1) {
        await db.retreatRoomUnit.upsert({
          where: {
            retreatDateId_roomOptionId_label: {
              retreatDateId: retreatDate.id,
              roomOptionId: syncedRoomOption.id,
              label: `${roomOption.label} ${index}`,
            },
          },
          create: {
            retreatDateId: retreatDate.id,
            roomOptionId: syncedRoomOption.id,
            label: `${roomOption.label} ${index}`,
            capacityUnits:
              syncedRoomOption.bookingUnit === RetreatBookingUnit.bed_space
                ? Math.max(syncedRoomOption.bedsPerPhysicalRoom || 1, 1)
                : 1,
            inventoryPoolId: syncedRoomOption.inventoryPoolId,
          },
          update: {
            inventoryPoolId: syncedRoomOption.inventoryPoolId,
            capacityUnits:
              syncedRoomOption.bookingUnit === RetreatBookingUnit.bed_space
                ? Math.max(syncedRoomOption.bedsPerPhysicalRoom || 1, 1)
                : 1,
          },
        });
      }
    }
  }

  return db.retreatDate.findUniqueOrThrow({
    where: { id: retreatDate.id },
    include: { roomOptions: { include: { ratePlans: true } } },
  });
}

async function getSyncedRetreatDateAndRoomOption(input: {
  retreatSlug: string;
  retreatDateId: string;
  roomOptionId: string;
}) {
  const retreatDate = await db.retreatDate.findFirstOrThrow({
    where: {
      retreatSlug: input.retreatSlug,
      externalDateId: input.retreatDateId,
    },
    include: {
      roomOptions: { include: { ratePlans: true, venueRoomGroup: true } },
      depositRules: {
        where: { active: true },
        orderBy: { createdAt: "desc" },
      },
      addons: {
        where: { active: true },
        include: { inventoryPool: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (retreatDate.status !== "open") {
    throw new Error("RETREAT_DATE_UNAVAILABLE");
  }
  const now = new Date();
  if (
    (retreatDate.bookingOpensAt && retreatDate.bookingOpensAt > now) ||
    (retreatDate.bookingClosesAt && retreatDate.bookingClosesAt <= now) ||
    retreatDate.endsAt <= now
  ) {
    throw new Error("RETREAT_BOOKING_WINDOW_CLOSED");
  }

  const roomOption =
    retreatDate.roomOptions.find((item) => item.externalRoomOptionId === input.roomOptionId) ||
    null;
  if (!roomOption) {
    throw new Error("ROOM_OPTION_NOT_FOUND");
  }

  const availableSpots = await getRoomAvailability(roomOption.id);
  if (roomOption.isWaitlistOnly || availableSpots <= 0) {
    throw new Error("ROOM_OPTION_UNAVAILABLE");
  }

  return { retreatDate, roomOption, availableSpots };
}

export async function getOperationalRetreatBySlug(
  slug: string
): Promise<RetreatCombinedContent | null> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });
  cacheTag("retreats-public");

  const [appTemplate, operationalDates] = await Promise.all([
    getPublishedRetreatExperienceTemplateBySlug(slug),
    getBookableOperationalDates(slug),
  ]);
  if (operationalDates.length === 0) return null;
  if (appTemplate) {
    const venues = await getRetreatVenues().catch((error) => {
      console.error("Unable to load optional Contentful venue details for app-owned event", error);
      return [];
    });
    return buildOperationalRetreatFromTemplate({
      template: appTemplate,
      dates: operationalDates,
      venues,
    });
  }

  const [cmsTemplates, venues] = await Promise.all([getRetreatTemplates(), getRetreatVenues()]);
  const template = cmsTemplates.find((item) => item.slug === slug);
  if (!template) {
    throw new Error(`CONTENTFUL_CONTENT_MISSING: retreatTemplate "${slug}" is not published`);
  }
  return buildOperationalRetreatFromTemplate({ template, dates: operationalDates, venues });
}

export async function listOperationalRetreats(): Promise<RetreatCombinedContent[]> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });
  cacheTag("retreats-public");

  const [appTemplates, operationalDates] = await Promise.all([
    listPublishedRetreatExperienceTemplates(),
    getBookableOperationalDates(),
  ]);
  const [cmsTemplates, venues] = await Promise.all([
    getRetreatTemplates().catch((error) => {
      console.error("Unable to load legacy Contentful event pages", error);
      return [];
    }),
    getRetreatVenues().catch((error) => {
      console.error("Unable to load optional Contentful venue details", error);
      return [];
    }),
  ]);
  const appSlugs = new Set(appTemplates.map((template) => template.slug));
  const templates = [
    ...appTemplates,
    ...cmsTemplates.filter((template) => !appSlugs.has(template.slug)),
  ];
  const templateBySlug = new Map(templates.map((template) => [template.slug, template]));
  const operationalDatesBySlug = new Map<string, OperationalRetreatDate[]>();

  for (const date of operationalDates) {
    const current = operationalDatesBySlug.get(date.retreatSlug) ?? [];
    current.push(date);
    operationalDatesBySlug.set(date.retreatSlug, current);
  }

  const slugs = new Set(operationalDatesBySlug.keys());
  const mergedRetreats = await Promise.all(
    [...slugs].map(async (slug) => {
      const dates = operationalDatesBySlug.get(slug) ?? [];
      const template = templateBySlug.get(slug);
      if (!template || (template.schedule.length === 0 && !template.scheduleMarkdown?.trim())) {
        return null;
      }
      return buildOperationalRetreatFromTemplate({ template, dates, venues });
    })
  );

  return mergedRetreats.filter((retreat): retreat is RetreatCombinedContent => Boolean(retreat));
}

export async function createRetreatCheckout(input: {
  retreatSlug: string;
  retreatDateId: string;
  roomOptionId: string;
  guestCount?: number;
  bedPreference?: unknown;
  purchaseMode: "self" | "gift";
  purchaserUserId?: string | null;
  purchaserFirstName: string;
  purchaserLastName: string;
  purchaserEmail: string;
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
  acceptedTermsVersion?: string | null;
  acceptedHealthWaiverVersion?: string | null;
  acceptedHealthDataVersion?: string | null;
  recipientFirstName?: string;
  recipientLastName?: string;
  recipientEmail?: string;
  recipientMessage?: string;
  deliveryTarget?: "recipient" | "buyer";
  paymentOption?: "deposit" | "pay_in_full";
  addons?: Array<{ addonId: string; quantity: number }>;
}) {
  if (input.purchaserUserId) {
    const purchaser = await db.user.findUnique({
      where: { id: input.purchaserUserId },
      select: { id: true, deletedAt: true },
    });
    if (!purchaser || purchaser.deletedAt) {
      throw new Error("USER_NOT_FOUND");
    }
    await assertNoUserCheckoutDisputeHold(input.purchaserUserId);
  }

  const { retreatDate, roomOption } = await getSyncedRetreatDateAndRoomOption({
    retreatSlug: input.retreatSlug,
    retreatDateId: input.retreatDateId,
    roomOptionId: input.roomOptionId,
  });
  const eventCapabilities = getRetreatEventCapabilities(
    retreatDate.eventKind,
    retreatDate.retreatType
  );

  const checkoutAcceptanceTypes = getRetreatCheckoutAcceptanceTypes({
    purchaseMode: input.purchaseMode,
    requiresPracticalRegistration: eventCapabilities.requiresCheckoutPracticalRegistration,
  });
  const acceptanceRequirements = checkoutAcceptanceTypes.map((type) => ({
    type,
    surface: input.purchaseMode === "gift" ? "retreat_gift_checkout" : "retreat_checkout",
  }));
  const acceptanceStates = input.purchaserUserId
    ? await assertCurrentAcceptances(input.purchaserUserId, acceptanceRequirements)
    : null;

  if (!input.purchaserUserId) {
    const guestAcceptanceTypes = checkoutAcceptanceTypes;
    const guestPolicies = await getCurrentPolicyVersions(guestAcceptanceTypes);
    const currentGuestVersions = new Map(
      guestAcceptanceTypes.map((type, index) => [type, guestPolicies[index]?.version || ""])
    );
    if (input.acceptedTermsVersion !== currentGuestVersions.get(AcceptanceType.terms)) {
      throw new Error("RETREAT_LEGAL_ACCEPTANCE_REQUIRED");
    }
  }

  const selectedGuestCount = Math.max(Math.trunc(input.guestCount || roomOption.guestsIncluded), 1);
  const onlinePair =
    retreatDate.eventKind === "online_workshop" &&
    selectedGuestCount === 2 &&
    input.purchaseMode === "self";
  // A buyer who shares the link themselves doesn't have to give us their guest's email.
  const sharesInvitation = onlinePair && input.deliveryTarget === "buyer";
  const guestTwoEmail =
    input.guestTwoEmail?.trim() && !sharesInvitation ? normalizeEmail(input.guestTwoEmail) : "";
  if (
    onlinePair &&
    (!input.guestTwoFirstName?.trim() ||
      !input.guestTwoLastName?.trim() ||
      (!sharesInvitation && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestTwoEmail)))
  )
    throw new Error("SECOND_GUEST_REQUIRED");
  if (
    onlinePair &&
    normalizeEmail(input.attendeeEmail || input.purchaserEmail) !==
      normalizeEmail(input.purchaserEmail)
  )
    throw new Error("ATTENDEE_REQUIRED");
  if (!eventCapabilities.allowsMultipleGuests && !onlinePair && selectedGuestCount !== 1) {
    throw new Error("RETREAT_GUEST_COUNT_INVALID");
  }
  const bedPreference = validateBedPreference(
    { bookingUnit: roomOption.bookingUnit, bedSetup: roomOption.venueRoomGroup?.bedSetup },
    selectedGuestCount,
    input.bedPreference
  );
  const ratePlans =
    roomOption.ratePlans.length > 0
      ? roomOption.ratePlans.map((ratePlan) => ({
          id: ratePlan.id,
          guestCount: ratePlan.guestCount,
          totalPricePence: ratePlan.totalPricePence,
          earlyBirdPricePence: ratePlan.earlyBirdPricePence,
          earlyBirdEndsAt: ratePlan.earlyBirdEndsAt,
          currency: ratePlan.currency,
          active: ratePlan.active,
        }))
      : [
          {
            id: `${roomOption.id}-default-rate`,
            guestCount: roomOption.guestsIncluded,
            totalPricePence: roomOption.pricePence,
            earlyBirdPricePence: null,
            earlyBirdEndsAt: null,
            currency: retreatDate.currency,
            active: true,
          },
        ];
  const allowedGuestCounts = Array.isArray(roomOption.allowedGuestCountsJson)
    ? roomOption.allowedGuestCountsJson.filter(
        (count): count is number => typeof count === "number"
      )
    : ratePlans.map((ratePlan) => ratePlan.guestCount);
  const selectedRatePlan = ratePlans.find((ratePlan) => ratePlan.guestCount === selectedGuestCount);
  const selectedTotalPricePence = selectedRatePlan
    ? getEffectiveRetreatRatePricePence(selectedRatePlan)
    : roomOption.pricePence;
  const configuredDepositRule = retreatDate.depositRules.find((rule) => rule.active);
  const terms =
    configuredDepositRule?.depositType === "percentage"
      ? stirlingTerms(
          retreatDate,
          configuredDepositRule.depositPercentageBasisPoints ?? undefined,
          programmeNow()
        )
      : undefined;
  // Someone who opened the page before the deadline must see the full price before paying it.
  if (
    terms?.fullPaymentOnly &&
    input.purchaseMode !== "gift" &&
    input.paymentOption !== "pay_in_full"
  )
    throw new Error("RETREAT_DEPOSIT_CLOSED");
  const depositRule: RetreatDepositRuleInput = terms?.fullPaymentOnly
    ? { depositType: "full_payment" }
    : configuredDepositRule
      ? resolveRetreatDepositRule(configuredDepositRule, {
          normalPricePence: roomOption.pricePence,
          depositPence: roomOption.depositAmountPence,
        })
      : {
          depositType: "fixed_amount",
          fixedDepositAmountPence: getRoomPriceDeposit(
            {
              normalPricePence: roomOption.pricePence,
              depositPence: roomOption.depositAmountPence ?? undefined,
            },
            selectedTotalPricePence
          ),
        };

  const requiresFullPayment = depositRule.depositType === "full_payment";
  const effectivePaymentOption = requiresFullPayment
    ? "pay_in_full"
    : (input.paymentOption ?? "deposit");
  const quote = quoteRetreatAccommodation({
    bookingUnit: roomOption.bookingUnit,
    quantity: 1,
    inventoryUnitsPerBooking: onlinePair ? 2 : roomOption.inventoryUnitsPerBooking,
    guestCount: selectedGuestCount,
    allowedGuestCounts,
    guestCountPerUnit: roomOption.guestCountPerUnit,
    ratePlans,
    depositRule,
    currency: retreatDate.currency,
  });
  const workshopProductId =
    requiresFullPayment && ["online_workshop", "in_person_workshop"].includes(retreatDate.eventKind)
      ? await workshopStripeProduct(retreatDate.id)
      : null;
  const addonSelections = (input.addons || []).map((selection) => ({
    addonId: normalizeText(selection.addonId, 120),
    quantity: Math.trunc(selection.quantity),
  }));
  if (
    new Set(addonSelections.map((selection) => selection.addonId)).size !==
      addonSelections.length ||
    addonSelections.some(
      (selection) => !selection.addonId || selection.quantity < 1 || selection.quantity > 10
    )
  ) {
    throw new Error("RETREAT_ADDON_INVALID");
  }
  if (input.purchaseMode === "gift" && addonSelections.length > 0) {
    throw new Error("RETREAT_GIFT_ADDONS_UNSUPPORTED");
  }
  const selectedAddons = addonSelections.map((selection) => {
    const addon = retreatDate.addons.find((candidate) => candidate.id === selection.addonId);
    if (!addon || addon.currency !== retreatDate.currency || addon.requiresTimeSlot) {
      throw new Error("RETREAT_ADDON_INVALID");
    }
    return {
      ...selection,
      addon,
      totalPricePence: addon.pricePence * selection.quantity,
    };
  });
  const addonTotalPence = selectedAddons.reduce(
    (sum, selection) => sum + selection.totalPricePence,
    0
  );

  const purchaserFirstName = normalizeText(input.purchaserFirstName, 80);
  const purchaserLastName = normalizeText(input.purchaserLastName, 80);
  const purchaserEmail = normalizeEmail(input.purchaserEmail);
  const purchaserName = `${purchaserFirstName} ${purchaserLastName}`.trim();

  const stripe = getStripeClient();
  const customerId = input.purchaserUserId
    ? await getOrCreateStripeCustomer({
        userId: input.purchaserUserId,
        email: purchaserEmail,
        name: purchaserName,
      })
    : undefined;

  if (input.purchaseMode === "gift") {
    const recipientFirstName = normalizeText(input.recipientFirstName || "", 80);
    const recipientLastName = normalizeText(input.recipientLastName || "", 80);
    const recipientEmail = normalizeEmail(input.recipientEmail || "");
    if (!recipientFirstName || !recipientLastName || !recipientEmail) {
      throw new Error("RECIPIENT_REQUIRED");
    }

    const giftPayInFullDiscountPence = 0;
    const giftTotalPence = Math.max(quote.totalPricePence, 0);
    const giftNonRefundableAmountPence = calculateRetreatNonRefundableAmount({
      retreatType: parseRetreatType(retreatDate.retreatType),
      totalPence: giftTotalPence,
      depositPence: Math.min(quote.depositPence, giftTotalPence),
    });

    const gift = await db.$transaction(async (tx) => {
      await assertRetreatCapacityAvailableForUpdate(
        tx,
        retreatDate.id,
        quote.totalGuestCount,
        retreatDate.capacity
      );
      await assertRetreatSelectionUnchanged(tx, retreatDate, roomOption);
      await assertRoomInventoryAvailableForUpdate(tx, roomOption.id, 1);
      return tx.giftPurchase.create({
        data: {
          code: retreatGiftCode(terms),
          type: "retreat",
          status: GiftPurchaseStatus.pending_payment,
          purchaserUserId: input.purchaserUserId || undefined,
          purchaserFirstName,
          purchaserLastName,
          purchaserEmail,
          recipientFirstName,
          recipientLastName,
          recipientEmail,
          recipientMessage: normalizeText(input.recipientMessage || "", 1000) || null,
          deliveryTarget: input.deliveryTarget === "buyer" ? "buyer" : "recipient",
          productSlug: input.retreatSlug,
          productTitleSnapshot: `${retreatDate.retreatTitleSnapshot} - ${roomOption.label}`,
          currency: retreatDate.currency,
          originalTotalPence: workshopProductId ? giftTotalPence : undefined,
          totalPaidPence: giftTotalPence,
          nonRefundableAmountPence: terms ? 0 : giftNonRefundableAmountPence,
          retreatDateId: retreatDate.id,
          retreatRoomOptionId: roomOption.id,
          retreatRatePlanId:
            selectedRatePlan && roomOption.ratePlans.some((plan) => plan.id === selectedRatePlan.id)
              ? selectedRatePlan.id
              : undefined,
          retreatGuestCount: quote.totalGuestCount,
          retreatBedPreference: bedPreference,
          expiresAt: new Date(Date.now() + RETREAT_PAYMENT_WINDOW_MS),
        },
      });
    });

    const successUrl = `${getBaseSiteUrl()}/retreats/checkout/success?session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = checkoutCancelUrl(input, {
      guests: quote.totalGuestCount,
      beds: bedPreference,
    });

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      expires_at: retreatCheckoutExpiry(),
      customer: customerId,
      customer_email: customerId ? undefined : purchaserEmail,
      success_url: successUrl,
      cancel_url: cancelUrl,
      billing_address_collection: "auto",
      allow_promotion_codes: workshopProductId ? true : undefined,
      line_items: workshopProductId
        ? [
            {
              price_data: {
                currency: retreatDate.currency.toLowerCase(),
                product: workshopProductId,
                unit_amount: quote.totalPricePence,
              },
              quantity: 1,
            },
          ]
        : [
            {
              price_data: {
                currency: retreatDate.currency.toLowerCase(),
                product_data: {
                  name: `${retreatDate.retreatTitleSnapshot} gift`,
                  description: `${roomOption.label} · ${formatDateRange(
                    retreatDate.startsAt,
                    retreatDate.endsAt
                  )}`,
                },
                unit_amount: giftTotalPence,
              },
              quantity: 1,
            },
          ],
      metadata: {
        kind: "retreat_gift",
        ...(workshopProductId ? { workshopDiscountVersion: "2" } : {}),
        giftPurchaseId: gift.id,
        retreatSlug: input.retreatSlug,
        retreatDateId: retreatDate.externalDateId,
        roomOptionId: roomOption.externalRoomOptionId,
        payInFullDiscountPence: String(giftPayInFullDiscountPence),
        userId: input.purchaserUserId || "",
      },
    });

    if (!session.url) throw new Error("STRIPE_CHECKOUT_URL_MISSING");

    await db.giftPurchase.update({
      where: { id: gift.id },
      data: { stripeCheckoutSessionId: session.id },
    });

    if (!input.purchaserUserId) {
      await createGuestAcceptanceEventsForRetreatPurchase({
        requiresPracticalRegistration: eventCapabilities.requiresCheckoutPracticalRegistration,
        purchaserEmail,
        surface: "retreat_gift_checkout_guest",
        giftPurchaseId: gift.id,
        retreatSlug: input.retreatSlug,
        retreatDateId: input.retreatDateId,
        roomOptionId: input.roomOptionId,
        purchaseMode: input.purchaseMode,
      });
    }

    return {
      giftPurchaseId: gift.id,
      checkoutUrl: session.url,
      analyticsAmountPence: session.amount_total,
      analyticsCheckoutKey: checkoutReference(session.id),
    };
  }

  const attendeeFirstName = normalizeText(input.attendeeFirstName || input.purchaserFirstName, 80);
  const attendeeLastName = normalizeText(input.attendeeLastName || input.purchaserLastName, 80);
  const attendeeEmail = normalizeEmail(input.attendeeEmail || purchaserEmail);
  if (!attendeeFirstName || !attendeeLastName || !attendeeEmail) {
    throw new Error("ATTENDEE_REQUIRED");
  }
  if (quote.totalGuestCount > 1 && guestTwoEmail && guestTwoEmail === attendeeEmail) {
    throw new Error("SECOND_GUEST_EMAIL_MUST_DIFFER");
  }

  const payInFullDiscountPence = 0;
  const payableAccommodationPence = Math.max(0, quote.totalPricePence);
  const payableTotalPence = payableAccommodationPence + addonTotalPence;
  const accommodationDepositPence = Math.min(quote.depositPence, payableAccommodationPence);
  const retreatType = parseRetreatType(retreatDate.retreatType);
  const refundDepositPence =
    requiresFullPayment && retreatType === "in_person"
      ? 0
      : accommodationDepositPence + addonTotalPence;
  const refundPolicySnapshot = getRetreatRefundPolicySnapshot({
    retreatType,
    totalPence: payableTotalPence,
    depositPence: refundDepositPence,
    startsAt: retreatDate.startsAt,
  });
  const nonRefundableAmountPence = terms ? 0 : refundPolicySnapshot.nonRefundableAmountPence;
  const paymentPlan = retreatDate.paymentPlanSnapshotJson as RetreatPaymentPlan | null;
  const instalmentDrafts = buildRetreatInstalmentPlan({
    balanceDueAt: terms?.balanceDueAt,
    totalPence: payableAccommodationPence,
    depositPence: accommodationDepositPence,
    startsAt: retreatDate.startsAt,
    // The event's single balance date replaces any configured schedule for new bookings.
    paymentPlan: terms ? null : paymentPlan,
    payInFull: effectivePaymentOption === "pay_in_full",
  }).map((instalment, index) =>
    index === 0
      ? { ...instalment, amountPence: instalment.amountPence + addonTotalPence }
      : instalment
  );
  const initialInstalment = instalmentDrafts[0];
  if (!initialInstalment) {
    throw new Error("RETREAT_PAYMENT_PLAN_INVALID");
  }
  const balanceAmountPence = Math.max(
    0,
    instalmentDrafts.slice(1).reduce((sum, instalment) => sum + instalment.amountPence, 0)
  );

  const booking = await db.$transaction(async (tx) => {
    await assertRetreatCapacityAvailableForUpdate(
      tx,
      retreatDate.id,
      quote.totalGuestCount,
      retreatDate.capacity
    );
    await assertRetreatSelectionUnchanged(tx, retreatDate, roomOption);
    await assertRoomInventoryAvailableForUpdate(tx, roomOption.id, onlinePair ? 2 : quote.quantity);
    for (const selection of selectedAddons) {
      await assertAddonInventoryAvailableForUpdate(
        tx,
        selection.addon.id,
        selection.quantity,
        selection.addon.inventoryPool?.totalQuantity ?? null
      );
    }
    return tx.retreatBooking.create({
      data: {
        retreatDateId: retreatDate.id,
        roomOptionId: roomOption.id,
        purchaserUserId: input.purchaserUserId || undefined,
        attendeeUserId:
          input.purchaserUserId && attendeeEmail === purchaserEmail
            ? input.purchaserUserId
            : undefined,
        purchaserFirstName,
        purchaserLastName,
        purchaserEmail,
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
        guestTwoEmail: guestTwoEmail || null,
        attendeeCount: quote.totalGuestCount,
        singleRoomRequested:
          roomOption.bookingUnit === RetreatBookingUnit.whole_room && quote.totalGuestCount === 1,
        roomType: roomOption.label,
        roomOptionLabelSnapshot: roomOption.label,
        roomOptionTypeSnapshot: roomOption.roomType,
        bedPreference,
        guestsIncluded: quote.totalGuestCount,
        acceptedTermsVersion: input.acceptedTermsVersion || null,
        acceptedHealthWaiverVersion: null,
        acceptedHealthDataVersion: null,
        complianceSnapshotJson:
          acceptanceStates || input.acceptedTermsVersion || input.acceptedHealthWaiverVersion
            ? {
                acceptanceStates:
                  acceptanceStates?.map((state) => ({
                    type: state.type,
                    policyVersionId: state.policyVersionId,
                    acceptanceEventId: state.acceptanceEventId,
                    version: state.currentVersion,
                    surface: state.surface,
                  })) || [],
                acceptedTermsVersion: input.acceptedTermsVersion || null,
                acceptedHealthWaiverVersion: null,
                acceptedHealthDataVersion: null,
                retreatDateId: retreatDate.id,
                roomOptionId: roomOption.id,
              }
            : undefined,
        originalTotalPence: workshopProductId ? payableTotalPence : undefined,
        totalPricePence: payableTotalPence,
        payInFullDiscountPence,
        nonRefundableAmountPence,
        depositAmountPence: initialInstalment.amountPence,
        balanceAmountPence,
        currency: retreatDate.currency,
        bookingStatus: "pending",
        paymentStatus: "unpaid",
        balancePaymentUrlToken: balanceAmountPence > 0 ? createBalanceToken() : null,
        balanceDueAt: terms?.balanceDueAt ?? retreatDate.balanceDueAt,
        paymentPlanSnapshotJson: toPrismaJson(
          onlinePair
            ? { ...paymentPlan, invitationDelivery: sharesInvitation ? "buyer" : "recipient" }
            : paymentPlan
        ),
        refundPolicySnapshotJson: toPrismaJson(
          terms ? { ...terms, initialDepositPence: refundDepositPence } : refundPolicySnapshot
        ),
        instalments: {
          create: instalmentDrafts.map((instalment) => ({
            sequence: instalment.sequence,
            kind: instalment.kind as RetreatInstalmentKind,
            label: instalment.label,
            amountPence: instalment.amountPence,
            dueAt: instalment.dueAt,
            publicPaymentToken: instalment.sequence > 1 ? createBalanceToken() : null,
          })),
        },
        attendees: {
          create: [
            {
              email: attendeeEmail,
              firstName: attendeeFirstName,
              lastName: attendeeLastName,
              displayName: `${attendeeFirstName} ${attendeeLastName}`.trim(),
              isPrimary: true,
              phone: normalizeText(input.phone || "", 40),
              emergencyContactName: normalizeText(input.emergencyContactName || "", 120),
              emergencyContactPhone: normalizeText(input.emergencyContactPhone || "", 40),
              dietaryRequirements: normalizeText(input.dietaryRequirements || "", 1000) || null,
              mobilityNeeds: normalizeText(input.mobilityNeeds || "", 1000) || null,
              isPurchaser: attendeeEmail === purchaserEmail,
              userId:
                input.purchaserUserId && attendeeEmail === purchaserEmail
                  ? input.purchaserUserId
                  : undefined,
              status:
                input.purchaserUserId && attendeeEmail === purchaserEmail
                  ? "claimed"
                  : "pending_claim",
              claimToken:
                input.purchaserUserId && attendeeEmail === purchaserEmail
                  ? null
                  : createBalanceToken(),
              claimedAt:
                input.purchaserUserId && attendeeEmail === purchaserEmail ? new Date() : null,
            },
            ...(quote.totalGuestCount > 1 && (guestTwoEmail || sharesInvitation)
              ? [
                  {
                    email: guestTwoEmail,
                    firstName: normalizeText(input.guestTwoFirstName || "", 80),
                    lastName: normalizeText(input.guestTwoLastName || "", 80),
                    displayName:
                      `${normalizeText(input.guestTwoFirstName || "", 80)} ${normalizeText(
                        input.guestTwoLastName || "",
                        80
                      )}`.trim(),
                    isPrimary: false,
                    isPurchaser: guestTwoEmail === purchaserEmail,
                    claimToken: createBalanceToken(),
                  },
                ]
              : []),
          ],
        },
        items: {
          create: [
            {
              itemType: eventCapabilities.usesLiveRoom
                ? "online_live_place"
                : eventCapabilities.admission === "ticket"
                  ? "ticket"
                  : "accommodation",
              inventoryPoolId: roomOption.inventoryPoolId,
              roomOptionId: roomOption.id,
              ratePlanId:
                selectedRatePlan &&
                roomOption.ratePlans.some((plan) => plan.id === selectedRatePlan.id)
                  ? selectedRatePlan.id
                  : undefined,
              quantity: quote.inventoryUnitsConsumed,
              guestCount: quote.totalGuestCount,
              unitPricePence: quote.unitPricePence,
              totalPricePence: payableAccommodationPence,
              currency: retreatDate.currency,
            },
            ...selectedAddons.map((selection) => ({
              itemType: "addon" as const,
              inventoryPoolId: selection.addon.inventoryPoolId,
              addonId: selection.addon.id,
              quantity: selection.quantity,
              guestCount: 0,
              unitPricePence: selection.addon.pricePence,
              totalPricePence: selection.totalPricePence,
              currency: selection.addon.currency,
            })),
          ],
        },
      },
      include: { retreatDate: true },
    });
  });

  const successUrl = `${getBaseSiteUrl()}/retreats/checkout/success?session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = checkoutCancelUrl(input, {
    guests: quote.totalGuestCount,
    beds: bedPreference,
    payInFull: !requiresFullPayment && effectivePaymentOption === "pay_in_full",
  });

  // Time has passed since the deposit was allowed, so check again as the payment page is made.
  const expiresAt =
    terms && balanceAmountPence > 0
      ? depositCheckoutExpiry(terms.balanceDueAt, programmeNow())
      : retreatCheckoutExpiry();
  if (!expiresAt) {
    await db.retreatBooking.update({
      where: { id: booking.id },
      data: {
        bookingStatus: RetreatBookingStatus.cancelled,
        cancelledAt: new Date(),
        instalments: {
          updateMany: { where: {}, data: { status: RetreatInstalmentStatus.cancelled } },
        },
      },
    });
    throw new Error("RETREAT_DEPOSIT_CLOSED");
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    expires_at: expiresAt,
    customer: customerId,
    customer_email: customerId ? undefined : purchaserEmail,
    success_url: successUrl,
    cancel_url: cancelUrl,
    billing_address_collection: "auto",
    allow_promotion_codes: workshopProductId ? true : undefined,
    line_items: workshopProductId
      ? [
          {
            price_data: {
              currency: retreatDate.currency.toLowerCase(),
              product: workshopProductId,
              unit_amount: quote.totalPricePence,
            },
            quantity: 1,
          },
          ...selectedAddons.map((selection) => ({
            price_data: {
              currency: retreatDate.currency.toLowerCase(),
              product_data: {
                name: selection.addon.name,
                metadata: { addonId: selection.addon.id },
              },
              unit_amount: selection.totalPricePence,
            },
            quantity: 1,
          })),
        ]
      : [
          {
            price_data: {
              currency: retreatDate.currency.toLowerCase(),
              product_data: {
                name: `${retreatDate.retreatTitleSnapshot} ${initialInstalment.label.toLowerCase()}`,
                description: `${roomOption.label}${selectedAddons.length ? ` + ${selectedAddons.length} extra${selectedAddons.length === 1 ? "" : "s"}` : ""} · ${formatDateRange(retreatDate.startsAt, retreatDate.endsAt)}`,
              },
              unit_amount: initialInstalment.amountPence,
            },
            quantity: 1,
          },
        ],
    metadata: {
      kind: "retreat_instalment",
      ...(workshopProductId ? { workshopDiscountVersion: "2" } : {}),
      bookingId: booking.id,
      instalmentSequence: String(initialInstalment.sequence),
      retreatSlug: input.retreatSlug,
      retreatDateId: retreatDate.externalDateId,
      roomOptionId: roomOption.externalRoomOptionId,
      userId: input.purchaserUserId || "",
    },
  });

  if (!session.url) {
    throw new Error("STRIPE_CHECKOUT_URL_MISSING");
  }

  await db.retreatBooking.update({
    where: { id: booking.id },
    data: {
      stripeDepositSessionId: session.id,
      instalments: {
        update: {
          where: {
            bookingId_sequence: {
              bookingId: booking.id,
              sequence: initialInstalment.sequence,
            },
          },
          data: { stripeCheckoutSessionId: session.id },
        },
      },
    },
  });

  if (!input.purchaserUserId) {
    await createGuestAcceptanceEventsForRetreatPurchase({
      requiresPracticalRegistration: eventCapabilities.requiresCheckoutPracticalRegistration,
      purchaserEmail,
      surface: "retreat_checkout_guest",
      retreatBookingId: booking.id,
      retreatSlug: input.retreatSlug,
      retreatDateId: input.retreatDateId,
      roomOptionId: input.roomOptionId,
      purchaseMode: input.purchaseMode,
    });
  }

  return {
    bookingId: booking.id,
    checkoutUrl: session.url,
    analyticsAmountPence: session.amount_total,
    analyticsCheckoutKey: checkoutReference(session.id),
  };
}

async function sendDepositConfirmationEmail(bookingId: string) {
  const booking = await db.retreatBooking.findUnique({
    where: { id: bookingId },
    include: {
      retreatDate: true,
      items: {
        where: { itemType: RetreatBookingItemType.addon },
        include: { addon: true },
      },
    },
  });
  if (!booking) return;

  const retreatDetailsUrl =
    booking.retreatDate.retreatType === "online"
      ? buildAbsoluteUrl(
          `/login?intent=online-workshop&email=${encodeURIComponent(booking.attendeeEmail)}&redirect=${encodeURIComponent(`/dashboard/retreats/${booking.id}/setup`)}`
        )
      : buildAbsoluteUrl(`/retreats/${booking.retreatDate.retreatSlug}`);
  const paidInFull = booking.balanceAmountPence <= 0;
  const refundNotes = bookedStirlingTerms(booking)?.notice;
  const guestInstructions = refundNotes
    ? registrationInstructions
    : booking.retreatDate.eventKind === "online_workshop" && booking.attendeeCount > 1
      ? `Each of you will need to complete your own registration details before the workshop. You can join from the same device or from different locations. ${
          (booking.paymentPlanSnapshotJson as { invitationDelivery?: string } | null)
            ?.invitationDelivery === "buyer"
            ? `We’ll send you a separate email with a link to share with ${booking.guestTwoFirstName || "your guest"}.`
            : `We’ll email ${booking.guestTwoFirstName || "your guest"} their own invitation.`
        }`
      : undefined;
  const paidAmountLabel = paidInFull ? "Payment received" : "Deposit paid";
  const bedArrangement = getBedPreferenceLabel(booking.bedPreference);
  const extras = booking.items.flatMap((item) =>
    item.addon ? [`${item.addon.name} × ${item.quantity}`] : []
  );
  await sendPostmarkReactEmail({
    to: booking.purchaserEmail,
    subject: `${booking.retreatDate.retreatTitleSnapshot}: ${
      paidInFull ? "payment received" : "deposit received"
    }`,
    react: RetreatBookingEmail({
      refundNotes,
      guestInstructions,
      firstName: booking.purchaserFirstName,
      retreatName: booking.retreatDate.retreatTitleSnapshot,
      retreatDates: formatDateRange(booking.retreatDate.startsAt, booking.retreatDate.endsAt),
      retreatLocation: booking.retreatDate.retreatLocationSnapshot,
      depositAmount: formatCurrency(booking.depositAmountPence, booking.currency),
      totalPrice: formatCurrency(booking.totalPricePence, booking.currency),
      remainderAmount: formatCurrency(booking.balanceAmountPence, booking.currency),
      remainderDueDate: booking.balanceDueAt ? formatDate(booking.balanceDueAt) : "Before arrival",
      retreatDetailsUrl,
      transactionRef: booking.id,
      paidInFull,
      bedArrangement,
      extras,
    }),
    textBody: `${paidInFull ? "Payment" : "Deposit"} received for ${booking.retreatDate.retreatTitleSnapshot}\nDates: ${formatDateRange(booking.retreatDate.startsAt, booking.retreatDate.endsAt)}${bedArrangement ? `\nBed arrangement: ${bedArrangement}` : ""}\n${paidAmountLabel}: ${formatCurrency(paidInFull ? booking.totalPricePence : booking.depositAmountPence, booking.currency)}\nRemaining balance: ${formatCurrency(booking.balanceAmountPence, booking.currency)}${extras.length ? `\nExtras: ${extras.join(", ")}` : ""}${!paidInFull && booking.balanceDueAt ? `\nBalance due by ${formatDate(booking.balanceDueAt)}` : ""}${refundNotes ? `\n${refundNotes}` : ""}${guestInstructions ? `\n${guestInstructions}` : ""}\nDetails: ${retreatDetailsUrl}`,
    tag: "retreat-deposit-confirmation",
    templateKey: "retreat-deposit-confirmation",
    metadata: {
      bookingId: booking.id,
      retreatSlug: booking.retreatDate.retreatSlug,
    },
    dispatchMode: "immediate_best_effort",
  });

  if (booking.balanceAmountPence > 0 && booking.balancePaymentUrlToken) {
    const paymentUrl = buildAbsoluteUrl(`/retreats/balance/${booking.balancePaymentUrlToken}`);
    await sendPostmarkReactEmail({
      to: booking.purchaserEmail,
      subject: `${booking.retreatDate.retreatTitleSnapshot}: balance payment link`,
      react: RetreatBalanceDueEmail({
        firstName: booking.purchaserFirstName,
        retreatName: booking.retreatDate.retreatTitleSnapshot,
        retreatDates: formatDateRange(booking.retreatDate.startsAt, booking.retreatDate.endsAt),
        balanceAmount: formatCurrency(booking.balanceAmountPence, booking.currency),
        dueDate: booking.balanceDueAt ? formatDate(booking.balanceDueAt) : "Before arrival",
        paymentUrl,
      }),
      textBody: `Your balance payment link for ${booking.retreatDate.retreatTitleSnapshot}\nAmount due: ${formatCurrency(booking.balanceAmountPence, booking.currency)}\nDue by: ${booking.balanceDueAt ? formatDate(booking.balanceDueAt) : "Before arrival"}\nPay here: ${paymentUrl}`,
      tag: "retreat-balance-due",
      templateKey: "retreat-balance-due",
      metadata: {
        bookingId: booking.id,
        retreatSlug: booking.retreatDate.retreatSlug,
      },
      dispatchMode: "immediate_best_effort",
    });
  }
}

async function sendRetreatBookingAdminNotification(bookingId: string) {
  const booking = await db.retreatBooking.findUnique({
    where: { id: bookingId },
    include: { retreatDate: true },
  });
  if (!booking) return;

  const paidPence = booking.depositPaidPence + booking.balancePaidPence;
  const paymentSummary = `${formatCurrency(paidPence, booking.currency)} received${
    booking.balanceAmountPence > 0
      ? `; ${formatCurrency(booking.balanceAmountPence, booking.currency)} remains`
      : "; paid in full"
  }.`;
  const adminUrl = buildAbsoluteUrl(`/admin/retreats/${booking.retreatDateId}`);
  const selection = [
    booking.roomOptionLabelSnapshot || booking.roomType || "Retreat place",
    getBedPreferenceLabel(booking.bedPreference),
  ]
    .filter(Boolean)
    .join(" · ");
  await sendRetreatOperationalEmail({
    subject: `New booking: ${booking.retreatDate.retreatTitleSnapshot}`,
    react: RetreatBookingAdminEmail({
      purchaserName: `${booking.purchaserFirstName} ${booking.purchaserLastName}`.trim(),
      purchaserEmail: booking.purchaserEmail,
      retreatName: booking.retreatDate.retreatTitleSnapshot,
      retreatDates: formatDateRange(booking.retreatDate.startsAt, booking.retreatDate.endsAt),
      selection,
      guestCount: booking.attendeeCount,
      paymentSummary,
      adminUrl,
    }),
    textBody: `New booking for ${booking.retreatDate.retreatTitleSnapshot}\nPurchaser: ${booking.purchaserFirstName} ${booking.purchaserLastName} (${booking.purchaserEmail})\nSelection: ${selection}\nGuests: ${booking.attendeeCount}\n${paymentSummary}\nOpen: ${adminUrl}`,
    tag: "retreat-booking-admin",
    templateKey: "retreat-booking-admin",
    metadata: { bookingId: booking.id, retreatDateId: booking.retreatDateId },
    dispatchMode: "immediate_best_effort",
  });
}

async function sendRetreatPaymentReceipt(bookingId: string, amountPaidPence: number) {
  const booking = await db.retreatBooking.findUnique({
    where: { id: bookingId },
    include: { retreatDate: true },
  });
  if (!booking) return;

  const retreatDetailsUrl = buildAbsoluteUrl(`/dashboard/retreats/${booking.id}`);
  const totalPaidPence = booking.depositPaidPence + booking.balancePaidPence;
  await sendPostmarkReactEmail({
    to: booking.purchaserEmail,
    subject: `${booking.retreatDate.retreatTitleSnapshot}: payment received`,
    react: RetreatPaymentReceiptEmail({
      firstName: booking.purchaserFirstName,
      retreatName: booking.retreatDate.retreatTitleSnapshot,
      retreatDates: formatDateRange(booking.retreatDate.startsAt, booking.retreatDate.endsAt),
      amountPaid: formatCurrency(amountPaidPence, booking.currency),
      totalPaid: formatCurrency(totalPaidPence, booking.currency),
      retreatDetailsUrl,
    }),
    textBody: `Payment received for ${booking.retreatDate.retreatTitleSnapshot}\nAmount received: ${formatCurrency(amountPaidPence, booking.currency)}\nTotal paid: ${formatCurrency(totalPaidPence, booking.currency)}\nDetails: ${retreatDetailsUrl}`,
    tag: "retreat-payment-receipt",
    templateKey: "retreat-payment-receipt",
    metadata: { bookingId: booking.id, retreatDateId: booking.retreatDateId },
    dispatchMode: "immediate_best_effort",
  });
}

async function refundPaymentReceivedAfterEventCancellation(bookingId: string) {
  const booking = await db.retreatBooking.findUnique({
    where: { id: bookingId },
    include: {
      retreatDate: { select: { status: true } },
      cancellationRequests: {
        where: { source: RetreatCancellationSource.event_cancelled },
        orderBy: { requestedAt: "desc" },
        take: 1,
      },
    },
  });
  if (booking?.retreatDate.status !== RetreatDateStatus.cancelled) return false;

  const request = booking.cancellationRequests[0];
  if (!request?.requestedByUserId) {
    console.error("Cancelled retreat payment has no event cancellation request", { bookingId });
    return true;
  }
  const refundableAmountPence = booking.depositPaidPence + booking.balancePaidPence;
  await db.retreatCancellationRequest.update({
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
  await approveRetreatCancellation({
    requestId: request.id,
    actorUserId: request.requestedByUserId,
    reason: request.reason,
  }).catch((error) => {
    console.error("Failed to refund payment received after retreat cancellation", error);
  });
  return true;
}

export async function processRetreatCheckoutCompleted(session: Stripe.Checkout.Session) {
  const bookingId = session.metadata?.bookingId;
  const kind = session.metadata?.kind;
  if (!bookingId || !kind) return false;

  const booking = await db.retreatBooking.findUnique({
    where: { id: bookingId },
    include: { retreatDate: true, items: true },
  });
  if (!booking) return false;
  // Some payment methods finish later. Stripe tells us again once the money has arrived.
  if (session.payment_status === "unpaid") return true;
  const workshopPayment =
    session.metadata?.workshopDiscountVersion === "2"
      ? await getWorkshopPayment({
          sessionId: session.id,
          expectedSessionId: booking.stripeDepositSessionId,
          reference: { bookingId },
          currency: booking.currency,
          productId: booking.retreatDate.stripeWorkshopProductId,
          originalTotalPence: booking.originalTotalPence ?? booking.totalPricePence,
          items: booking.items.map((item) => ({
            id: item.id,
            addonId: item.addonId,
            // A pair ticket uses two places but is charged once.
            originalPence: item.addonId ? item.unitPricePence * item.quantity : item.unitPricePence,
          })),
        })
      : null;
  const workshopRefundPolicy = workshopPayment
    ? getRetreatRefundPolicySnapshot({
        retreatType: parseRetreatType(booking.retreatDate.retreatType),
        totalPence: workshopPayment.totalPence,
        depositPence: 0,
        startsAt: booking.retreatDate.startsAt,
      })
    : null;

  if (
    !workshopPayment &&
    booking.stripePromotionCodeId &&
    (session.id !== booking.stripeDepositSessionId ||
      session.amount_total !== booking.totalPricePence ||
      !["paid", "no_payment_required"].includes(session.payment_status))
  )
    throw new Error("WORKSHOP_PAYMENT_MISMATCH");
  // Otherwise only a free booking can be complete without a payment.
  if (
    session.payment_status !== "paid" &&
    !workshopPayment &&
    !booking.stripePromotionCodeId &&
    booking.totalPricePence > 0
  )
    throw new Error("RETREAT_PAYMENT_MISMATCH");

  const paymentIntentId =
    workshopPayment?.paymentIntentId ||
    (typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id);

  const amountPence = session.amount_total ?? 0;
  type Outcome =
    | { kind: "applied" }
    | { kind: "settled" }
    | { kind: "free"; reason: PaymentReturnedReason }
    | { kind: "return"; id: string; reason: PaymentReturnedReason };
  // Whether this payment can be used is decided from what is saved now, with the date locked.
  // Notices can overlap, so what was read above may already be out of date.
  const readLocked = async (tx: Prisma.TransactionClient) => {
    await lockRetreatDate(tx, booking.retreatDateId);
    const current = await tx.retreatBooking.findUniqueOrThrow({
      where: { id: bookingId },
      include: { retreatDate: true, items: true, instalments: true },
    });
    return {
      current,
      eventCancelled: current.retreatDate.status === RetreatDateStatus.cancelled,
      bookingClosed:
        current.bookingStatus === RetreatBookingStatus.cancelled ||
        current.bookingStatus === RetreatBookingStatus.refunded,
      earlierReturn: paymentIntentId
        ? await findBookingReturn(tx, bookingId, paymentIntentId)
        : null,
    };
  };
  const giveBack = async (
    tx: Prisma.TransactionClient,
    reason: PaymentReturnedReason
  ): Promise<Outcome> =>
    paymentIntentId && amountPence > 0
      ? {
          kind: "return",
          reason,
          id: await recordBookingReturn(tx, { booking, paymentIntentId, amountPence, reason }),
        }
      : { kind: "free", reason };
  /** Returns true when there is nothing more to do for this payment. */
  const finishUnlessApplied = async (outcome: Outcome) => {
    if (outcome.kind === "applied") return false;
    if (outcome.kind === "return")
      await returnUnappliedPayment({
        reference: { retreatRefundId: outcome.id },
        reason: outcome.reason,
        paymentIntentId,
      });
    if (outcome.kind === "free")
      await sendReturnEmails(
        {
          to: booking.purchaserEmail,
          firstName: booking.purchaserFirstName,
          retreatDate: booking.retreatDate,
          about: { bookingId },
          amountPence: 0,
          currency: booking.currency,
        },
        outcome.reason,
        "free"
      );
    return true;
  };

  if (kind === "retreat_instalment") {
    const instalmentSequence = Number(session.metadata?.instalmentSequence || "1");
    const paidAt = new Date();
    const outcome = await db.$transaction(async (tx): Promise<Outcome> => {
      const { current, eventCancelled, bookingClosed, earlierReturn } = await readLocked(tx);
      if (earlierReturn) return { kind: "return", ...earlierReturn };
      const instalment = current.instalments.find((item) => item.sequence === instalmentSequence);
      if (!instalment) return { kind: "settled" };
      if (
        instalment.status === RetreatInstalmentStatus.paid ||
        instalment.status === RetreatInstalmentStatus.refunded
      )
        // A different payment for a settled instalment was made by mistake, for example from a
        // second browser tab. A fully discounted ticket has no payment to compare.
        return paymentIntentId &&
          instalment.stripePaymentIntentId &&
          instalment.stripePaymentIntentId !== paymentIntentId
          ? giveBack(tx, "duplicate")
          : { kind: "settled" };

      if (!eventCancelled) {
        if (bookingClosed) {
          // A free order has no record of its return, so its instalment shows it was dealt with.
          if (!paymentIntentId && instalment.status === RetreatInstalmentStatus.cancelled)
            return { kind: "settled" };
          await tx.retreatBookingInstalment.update({
            where: { id: instalment.id },
            data: {
              status: RetreatInstalmentStatus.cancelled,
              stripePaymentIntentId: paymentIntentId || undefined,
            },
          });
          return giveBack(tx, instalmentSequence === 1 ? "unavailable" : "cancelled");
        }
        if (instalmentSequence === 1 && current.bookingStatus === RetreatBookingStatus.pending) {
          const holdEnded = Date.now() - current.createdAt.getTime() >= RETREAT_PAYMENT_WINDOW_MS;
          const place = current.items.find((item) => !item.addonId);
          const option =
            holdEnded && current.roomOptionId
              ? await tx.retreatRoomOption.findUnique({ where: { id: current.roomOptionId } })
              : null;
          if (
            holdEnded &&
            !(await isLapsedRetreatPlaceFree(tx, {
              retreatDate: current.retreatDate,
              guestCount: current.attendeeCount,
              roomOptionId: current.roomOptionId,
              bookings: Math.max(
                1,
                Math.round(
                  (place?.quantity ?? 1) / Math.max(option?.inventoryUnitsPerBooking ?? 1, 1)
                )
              ),
              addons: current.items.flatMap((item) =>
                item.addonId ? [{ addonId: item.addonId, quantity: item.quantity }] : []
              ),
            }))
          ) {
            await tx.retreatBooking.update({
              where: { id: bookingId },
              data: { bookingStatus: RetreatBookingStatus.cancelled, cancelledAt: paidAt },
            });
            await tx.retreatBookingInstalment.updateMany({
              where: { bookingId, status: RetreatInstalmentStatus.pending },
              data: { status: RetreatInstalmentStatus.cancelled },
            });
            await tx.retreatBookingInstalment.update({
              where: { id: instalment.id },
              data: { stripePaymentIntentId: paymentIntentId || undefined },
            });
            return giveBack(tx, "unavailable");
          }
        }
      }
      const claimed = await tx.retreatBookingInstalment.updateMany({
        where: {
          bookingId: booking.id,
          sequence: instalmentSequence,
          status: { notIn: [RetreatInstalmentStatus.paid, RetreatInstalmentStatus.refunded] },
        },
        data: {
          status: RetreatInstalmentStatus.paid,
          ...(workshopPayment ? { amountPence: workshopPayment.totalPence } : {}),
          paidAt,
          stripePaymentIntentId: paymentIntentId || undefined,
        },
      });
      if (claimed.count === 0) return { kind: "settled" };
      if (workshopPayment) {
        for (const item of workshopPayment.items) {
          await tx.retreatBookingItem.update({
            where: { id: item.id },
            data: { totalPricePence: item.totalPence },
          });
        }
      }

      const instalments = await tx.retreatBookingInstalment.findMany({
        where: { bookingId: booking.id },
        orderBy: { sequence: "asc" },
      });
      const paidInstalments = instalments.filter(
        (instalment) => instalment.status === RetreatInstalmentStatus.paid
      );
      const depositPaidPence = paidInstalments
        .filter((instalment) => instalment.kind === RetreatInstalmentKind.deposit)
        .reduce((sum, instalment) => sum + instalment.amountPence, 0);
      const fullPaymentPaidPence = paidInstalments
        .filter((instalment) => instalment.kind === RetreatInstalmentKind.full_payment)
        .reduce((sum, instalment) => sum + instalment.amountPence, 0);
      const nonDepositInstalmentPaidPence = paidInstalments
        .filter(
          (instalment) =>
            instalment.kind !== RetreatInstalmentKind.deposit &&
            instalment.kind !== RetreatInstalmentKind.full_payment
        )
        .reduce((sum, instalment) => sum + instalment.amountPence, 0);
      // A refundable deposit is still part of the full payment for accounting.
      const snapshot = current.refundPolicySnapshotJson;
      const initialDeposit =
        snapshot &&
        typeof snapshot === "object" &&
        "initialDepositPence" in snapshot &&
        typeof snapshot.initialDepositPence === "number"
          ? snapshot.initialDepositPence
          : current.nonRefundableAmountPence || current.depositAmountPence;
      const accountedDepositPaidPence = fullPaymentPaidPence
        ? Math.min(
            workshopRefundPolicy ? workshopRefundPolicy.nonRefundableAmountPence : initialDeposit,
            fullPaymentPaidPence
          )
        : depositPaidPence;
      const accountedBalancePaidPence = fullPaymentPaidPence
        ? Math.max(0, fullPaymentPaidPence - accountedDepositPaidPence) +
          nonDepositInstalmentPaidPence
        : nonDepositInstalmentPaidPence;
      const allPaid = instalments.every(
        (instalment) => instalment.status === RetreatInstalmentStatus.paid
      );
      const nonInitialPaymentMade = accountedBalancePaidPence > 0 && !allPaid;

      await tx.retreatBooking.update({
        where: { id: booking.id },
        data: {
          ...(workshopPayment && workshopRefundPolicy
            ? {
                totalPricePence: workshopPayment.totalPence,
                depositAmountPence: workshopPayment.totalPence,
                balanceAmountPence: 0,
                originalTotalPence: workshopPayment.originalTotalPence,
                promotionDiscountPence: workshopPayment.promotionDiscountPence,
                promotionCodeSnapshot: workshopPayment.promotionCodeSnapshot,
                stripePromotionCodeId: workshopPayment.stripePromotionCodeId,
                nonRefundableAmountPence: workshopRefundPolicy.nonRefundableAmountPence,
                refundPolicySnapshotJson: toPrismaJson(workshopRefundPolicy),
              }
            : {}),
          paymentStatus: allPaid
            ? RetreatPaymentStatus.paid_in_full
            : nonInitialPaymentMade
              ? RetreatPaymentStatus.partially_paid
              : RetreatPaymentStatus.deposit_paid,
          bookingStatus: allPaid
            ? RetreatBookingStatus.paid_in_full
            : RetreatBookingStatus.balance_due,
          depositPaidPence: accountedDepositPaidPence,
          depositPaidAt:
            depositPaidPence > 0 || fullPaymentPaidPence > 0 ? paidAt : current.depositPaidAt,
          balancePaidPence: accountedBalancePaidPence,
          balancePaidAt: allPaid ? paidAt : current.balancePaidAt,
          stripeDepositPaymentIntentId:
            instalmentSequence === 1
              ? paymentIntentId || current.stripeDepositPaymentIntentId
              : current.stripeDepositPaymentIntentId,
          stripeBalancePaymentIntentId:
            instalmentSequence > 1
              ? paymentIntentId || current.stripeBalancePaymentIntentId
              : current.stripeBalancePaymentIntentId,
        },
      });
      return { kind: "applied" };
    });

    if (await finishUnlessApplied(outcome)) return true;

    if (await refundPaymentReceivedAfterEventCancellation(booking.id)) return true;

    if (instalmentSequence === 1) {
      await assignRoomUnitAfterPayment(booking.id);
      await ensureRetreatOnlineAccessEntitlement(booking.id);
      await Promise.allSettled([
        sendDepositConfirmationEmail(booking.id),
        sendRetreatBookingAdminNotification(booking.id),
        inviteRetreatBookingAttendees(booking.id),
      ]);
    } else {
      const paidInstalment = await db.retreatBookingInstalment.findUnique({
        where: {
          bookingId_sequence: { bookingId: booking.id, sequence: instalmentSequence },
        },
        select: { amountPence: true },
      });
      if (paidInstalment) {
        await sendRetreatPaymentReceipt(booking.id, paidInstalment.amountPence).catch((error) => {
          console.error("Failed to send retreat payment receipt", error);
        });
      }
    }
    return true;
  }

  if (kind === "retreat_deposit") {
    const paymentStatus =
      booking.balanceAmountPence > 0
        ? RetreatPaymentStatus.deposit_paid
        : RetreatPaymentStatus.paid_in_full;
    const bookingStatus =
      booking.balanceAmountPence > 0
        ? RetreatBookingStatus.balance_due
        : RetreatBookingStatus.paid_in_full;

    const claimed = await db.retreatBooking.updateMany({
      where: {
        id: booking.id,
        paymentStatus: RetreatPaymentStatus.unpaid,
      },
      data: {
        paymentStatus,
        bookingStatus,
        depositPaidPence: booking.depositAmountPence,
        depositPaidAt: new Date(),
        stripeDepositPaymentIntentId: paymentIntentId || booking.stripeDepositPaymentIntentId,
      },
    });
    if (claimed.count === 0) return true;
    if (await refundPaymentReceivedAfterEventCancellation(booking.id)) return true;
    await assignRoomUnitAfterPayment(booking.id);
    await ensureRetreatOnlineAccessEntitlement(booking.id);
    await Promise.allSettled([
      sendDepositConfirmationEmail(booking.id),
      sendRetreatBookingAdminNotification(booking.id),
      inviteRetreatBookingAttendees(booking.id),
    ]);
    return true;
  }

  if (kind === "retreat_balance") {
    const amountPaidPence = booking.balanceAmountPence;
    const outcome = await db.$transaction(async (tx): Promise<Outcome> => {
      const { current, eventCancelled, bookingClosed, earlierReturn } = await readLocked(tx);
      if (earlierReturn) return { kind: "return", ...earlierReturn };
      if (current.stripeBalancePaymentIntentId && !paymentIntentId) return { kind: "settled" };
      if (current.stripeBalancePaymentIntentId === paymentIntentId && paymentIntentId)
        return { kind: "settled" };
      if (current.paymentStatus === RetreatPaymentStatus.paid_in_full)
        return paymentIntentId ? giveBack(tx, "duplicate") : { kind: "settled" };
      if (bookingClosed && !eventCancelled) return giveBack(tx, "cancelled");
      await tx.retreatBooking.update({
        where: { id: bookingId },
        data: {
          paymentStatus: RetreatPaymentStatus.paid_in_full,
          bookingStatus: RetreatBookingStatus.paid_in_full,
          balancePaidPence: current.balanceAmountPence,
          balancePaidAt: new Date(),
          stripeBalancePaymentIntentId: paymentIntentId || undefined,
        },
      });
      return { kind: "applied" };
    });
    if (await finishUnlessApplied(outcome)) return true;
    if (await refundPaymentReceivedAfterEventCancellation(booking.id)) return true;
    await sendRetreatPaymentReceipt(booking.id, amountPaidPence).catch((error) => {
      console.error("Failed to send retreat balance receipt", error);
    });
    return true;
  }

  return false;
}

/** A payment method that finishes later has failed, so no money arrived. */
export async function processRetreatCheckoutFailed(session: Stripe.Checkout.Session) {
  const bookingId = session.metadata?.bookingId;
  const kind = session.metadata?.kind;
  if (!bookingId || (kind !== "retreat_instalment" && kind !== "retreat_balance")) return false;
  const booking = await db.retreatBooking.findUnique({
    where: { id: bookingId },
    include: { retreatDate: true },
  });
  if (!booking) return false;

  const failed = await db.$transaction(async (tx) => {
    await lockRetreatDate(tx, booking.retreatDateId);
    // The page can be paid again only once this one is forgotten. Each match happens once.
    if (kind === "retreat_balance") {
      const { count } = await tx.retreatBooking.updateMany({
        where: {
          id: bookingId,
          stripeBalanceSessionId: session.id,
          paymentStatus: { not: RetreatPaymentStatus.paid_in_full },
        },
        data: { stripeBalanceSessionId: null },
      });
      return count ? "balance" : null;
    }
    const sequence = Number(session.metadata?.instalmentSequence || "1");
    if (sequence > 1) {
      const { count } = await tx.retreatBookingInstalment.updateMany({
        where: {
          bookingId,
          sequence,
          stripeCheckoutSessionId: session.id,
          status: RetreatInstalmentStatus.pending,
        },
        data: { stripeCheckoutSessionId: null },
      });
      return count ? "balance" : null;
    }
    const { count } = await tx.retreatBooking.updateMany({
      where: { id: bookingId, bookingStatus: RetreatBookingStatus.pending },
      data: {
        bookingStatus: RetreatBookingStatus.cancelled,
        paymentStatus: RetreatPaymentStatus.failed,
        cancelledAt: new Date(),
      },
    });
    if (!count) return null;
    await tx.retreatBookingInstalment.updateMany({
      where: { bookingId, status: RetreatInstalmentStatus.pending },
      data: { status: RetreatInstalmentStatus.cancelled },
    });
    return "first";
  });
  if (failed)
    await sendPaymentFailedEmail(
      {
        to: booking.purchaserEmail,
        firstName: booking.purchaserFirstName,
        retreatDate: booking.retreatDate,
        about: { bookingId },
      },
      failed === "balance"
    );
  return true;
}

export async function createRetreatBalanceCheckout(input: {
  bookingId: string;
  userId?: string | null;
  token?: string | null;
}) {
  const booking = await db.retreatBooking.findUnique({
    where: { id: input.bookingId },
    include: {
      retreatDate: true,
      guestAcceptanceEvents: {
        select: { type: true, version: true },
      },
      instalments: {
        orderBy: { sequence: "asc" },
      },
    },
  });
  if (!booking) throw new Error("NOT_FOUND");
  if (booking.retreatDate.status === RetreatDateStatus.cancelled) {
    throw new Error("RETREAT_CANCELLED");
  }

  const authorized =
    (input.userId &&
      (booking.purchaserUserId === input.userId || booking.attendeeUserId === input.userId)) ||
    (input.token && booking.balancePaymentUrlToken === input.token);
  if (!authorized) throw new Error("FORBIDDEN");
  if (
    booking.balanceAmountPence <= 0 ||
    booking.paymentStatus === "paid_in_full" ||
    ["cancelled", "refunded"].includes(booking.bookingStatus)
  ) {
    throw new Error("BALANCE_NOT_DUE");
  }

  // Checkout asks for the terms only; attendees give health agreements separately in My Studio.
  const snapshot = booking.complianceSnapshotJson as {
    acceptanceStates?: Array<{ type?: string; version?: string }>;
  } | null;
  const acceptedTerms =
    booking.acceptedTermsVersion ||
    [
      ...booking.guestAcceptanceEvents,
      ...(Array.isArray(snapshot?.acceptanceStates) ? snapshot.acceptanceStates : []),
    ].some((item) => item.type === AcceptanceType.terms && item.version);
  if (!acceptedTerms) throw new Error("ORIGINAL_ACCEPTANCE_EVIDENCE_MISSING");
  await assertNoResourceDisputeHold("retreat_booking", booking.id);

  const nextInstalment =
    booking.instalments.find((instalment) => instalment.status === "pending") || null;
  const checkoutAmountPence = nextInstalment?.amountPence || booking.balanceAmountPence;
  if (checkoutAmountPence <= 0) {
    throw new Error("BALANCE_NOT_DUE");
  }

  const stripe = getStripeClient();
  const customerId = booking.purchaserUserId
    ? await getOrCreateStripeCustomer({
        userId: booking.purchaserUserId,
        email: booking.purchaserEmail,
        name: `${booking.purchaserFirstName} ${booking.purchaserLastName}`.trim(),
      })
    : undefined;

  const returnPath = input.userId
    ? `/dashboard/retreats/${booking.id}?balance=success`
    : `/retreats/balance/${booking.balancePaymentUrlToken}?checkout=success`;
  const cancelPath = input.userId
    ? `/dashboard/retreats/${booking.id}?balance=cancelled`
    : `/retreats/balance/${booking.balancePaymentUrlToken}?checkout=cancelled`;

  // Close an earlier payment page for the same amount, so it cannot be paid twice.
  const earlierSessionId = nextInstalment
    ? nextInstalment.stripeCheckoutSessionId
    : booking.stripeBalanceSessionId;
  if (earlierSessionId) {
    const earlier = await stripe.checkout.sessions.retrieve(earlierSessionId).catch(() => null);
    if (earlier?.status === "complete") throw new Error("BALANCE_PAYMENT_PROCESSING");
    if (earlier?.status === "open") await stripe.checkout.sessions.expire(earlierSessionId);
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer: customerId,
    customer_email: customerId ? undefined : booking.purchaserEmail,
    success_url: buildAbsoluteUrl(returnPath),
    cancel_url: buildAbsoluteUrl(cancelPath),
    line_items: [
      {
        price_data: {
          currency: booking.currency.toLowerCase(),
          product_data: {
            name: nextInstalment
              ? `${booking.retreatDate.retreatTitleSnapshot}: ${nextInstalment.label}`
              : `${booking.retreatDate.retreatTitleSnapshot} balance`,
            description: formatDateRange(booking.retreatDate.startsAt, booking.retreatDate.endsAt),
          },
          unit_amount: checkoutAmountPence,
        },
        quantity: 1,
      },
    ],
    metadata: {
      kind: nextInstalment ? "retreat_instalment" : "retreat_balance",
      bookingId: booking.id,
      retreatSlug: booking.retreatDate.retreatSlug,
      userId: input.userId || "",
      instalmentSequence: nextInstalment ? String(nextInstalment.sequence) : "",
    },
  });

  if (!session.url) throw new Error("STRIPE_CHECKOUT_URL_MISSING");

  if (nextInstalment) {
    await db.retreatBookingInstalment.update({
      where: { id: nextInstalment.id },
      data: { stripeCheckoutSessionId: session.id },
    });
  } else {
    await db.retreatBooking.update({
      where: { id: booking.id },
      data: { stripeBalanceSessionId: session.id },
    });
  }

  return {
    checkoutUrl: session.url,
  };
}

export async function getAdminRetreatEvidence(retreatDateId: string) {
  const retreatDate = await db.retreatDate.findUnique({
    where: { id: retreatDateId },
    include: {
      bookings: {
        orderBy: { createdAt: "asc" },
        include: {
          guestAcceptanceEvents: {
            orderBy: [{ acceptedAt: "asc" }, { createdAt: "asc" }],
          },
        },
      },
      giftPurchases: {
        orderBy: { createdAt: "asc" },
        include: {
          guestAcceptanceEvents: {
            orderBy: [{ acceptedAt: "asc" }, { createdAt: "asc" }],
          },
        },
      },
    },
  });
  if (!retreatDate) {
    throw new Error("NOT_FOUND");
  }

  return {
    retreatDateId: retreatDate.id,
    bookings: retreatDate.bookings.map((booking) => ({
      id: booking.id,
      purchaserEmail: booking.purchaserEmail,
      attendeeEmail: booking.attendeeEmail,
      paymentStatus: booking.paymentStatus,
      bookingStatus: booking.bookingStatus,
      guestAcceptances: booking.guestAcceptanceEvents.map((event) => ({
        id: event.id,
        purchaserEmail: event.purchaserEmail,
        type: event.type,
        version: event.version,
        acceptedAt: event.acceptedAt.toISOString(),
        surface: event.acceptanceSurface,
      })),
    })),
    gifts: retreatDate.giftPurchases.map((gift) => ({
      id: gift.id,
      purchaserEmail: gift.purchaserEmail,
      recipientEmail: gift.recipientEmail,
      status: gift.status,
      guestAcceptances: gift.guestAcceptanceEvents.map((event) => ({
        id: event.id,
        purchaserEmail: event.purchaserEmail,
        type: event.type,
        version: event.version,
        acceptedAt: event.acceptedAt.toISOString(),
        surface: event.acceptanceSurface,
      })),
    })),
  };
}

export async function getRetreatBalancePaymentStateByToken(token: string) {
  const booking = await db.retreatBooking.findFirst({
    where: { balancePaymentUrlToken: token },
    include: {
      retreatDate: true,
      instalments: {
        orderBy: { sequence: "asc" },
      },
    },
  });
  if (!booking) throw new Error("NOT_FOUND");
  const nextInstalment =
    booking.instalments.find((instalment) => instalment.status === "pending") || null;

  return {
    bookingId: booking.id,
    retreatSlug: booking.retreatDate.retreatSlug,
    retreatTitle: booking.retreatDate.retreatTitleSnapshot,
    retreatLocation: booking.retreatDate.retreatLocationSnapshot,
    dateLabel: formatDateRange(booking.retreatDate.startsAt, booking.retreatDate.endsAt),
    purchaserName: `${booking.purchaserFirstName} ${booking.purchaserLastName}`.trim(),
    balanceAmountPence:
      booking.paymentStatus === "paid_in_full"
        ? 0
        : nextInstalment?.amountPence || booking.balanceAmountPence,
    currency: booking.currency,
    paymentStatus: booking.paymentStatus,
    refundNotes: bookedStirlingTerms(booking)?.notice,
    dueDate:
      booking.paymentStatus === "paid_in_full"
        ? null
        : balanceDate(
            booking.retreatDate,
            booking.balanceDueAt,
            nextInstalment?.dueAt
          )?.toISOString() || null,
  };
}

export async function getMyRetreatBookings(userId: string) {
  const bookings = await db.retreatBooking.findMany({
    where: {
      OR: [{ purchaserUserId: userId }, { attendeeUserId: userId }],
    },
    include: {
      retreatDate: true,
      roomOption: true,
      attendees: {
        where: { status: { not: "cancelled" } },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      },
      items: { where: { itemType: RetreatBookingItemType.addon }, include: { addon: true } },
      cancellationRequests: { orderBy: { requestedAt: "desc" }, take: 1 },
    },
    orderBy: { retreatDate: { startsAt: "asc" } },
  });

  return Promise.all(
    bookings.map(async (booking) => ({
      id: booking.id,
      registrations: await Promise.all(
        booking.attendees.map(async (attendee) => ({
          id: attendee.id,
          name: `${attendee.firstName} ${attendee.lastName}`.trim(),
          isOwn: attendee.userId === userId,
          complete: (
            await getAttendeeReadiness(
              attendee,
              getRetreatEventCapabilities(booking.retreatDate.eventKind)
                .requiresPracticalRegistration
            )
          ).complete,
        }))
      ),
      retreatDateId: booking.retreatDate.id,
      retreatSlug: booking.retreatDate.retreatSlug,
      retreatTitle: booking.retreatDate.retreatTitleSnapshot,
      retreatType: booking.retreatDate.retreatType,
      eventKind: booking.retreatDate.eventKind,
      location: booking.retreatDate.retreatLocationSnapshot,
      startsAt: booking.retreatDate.startsAt.toISOString(),
      endsAt: booking.retreatDate.endsAt.toISOString(),
      bookingStatus: booking.bookingStatus,
      paymentStatus: booking.paymentStatus,
      totalPricePence: booking.totalPricePence,
      depositPaidPence: booking.depositPaidPence,
      balanceAmountPence: booking.paymentStatus === "paid_in_full" ? 0 : booking.balanceAmountPence,
      balanceDueAt: booking.balanceDueAt?.toISOString() || null,
      refundNotes: bookedStirlingTerms(booking)?.notice,
      roomType: booking.roomOptionLabelSnapshot || booking.roomType,
      attendeeCount: booking.attendeeCount,
      addons: booking.items.flatMap((item) =>
        item.addon
          ? [
              {
                id: item.addon.id,
                name: item.addon.name,
                quantity: item.quantity,
                totalPricePence: item.totalPricePence,
              },
            ]
          : []
      ),
      dietaryRequirements: booking.attendeeUserId === userId ? booking.dietaryRequirements : null,
      medicalConditions: booking.attendeeUserId === userId ? booking.medicalConditions : null,
      mobilityNeeds: booking.attendeeUserId === userId ? booking.mobilityNeeds : null,
      liveRoomPrepared: booking.retreatDate.onlineRoomSetupStatus === "ready",
      canPayBalance:
        booking.purchaserUserId === userId &&
        booking.paymentStatus !== "paid_in_full" &&
        booking.balanceAmountPence > 0,
      canRequestCancellation:
        booking.purchaserUserId === userId &&
        ACTIVE_RETREAT_BOOKING_STATUSES.includes(booking.bookingStatus) &&
        booking.retreatDate.startsAt > new Date() &&
        !booking.cancellationRequests.some((request) =>
          OPEN_RETREAT_CANCELLATION_STATUSES.includes(request.status)
        ),
      latestCancellation: serializeCancellationRequest(booking.cancellationRequests[0] || null),
    }))
  );
}

export async function getMyRetreatBookingDetail(userId: string, bookingId: string) {
  const booking = await db.retreatBooking.findFirst({
    where: {
      id: bookingId,
      OR: [{ purchaserUserId: userId }, { attendeeUserId: userId }],
    },
    include: {
      retreatDate: true,
      roomOption: true,
      attendees: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
      items: { where: { itemType: RetreatBookingItemType.addon }, include: { addon: true } },
      cancellationRequests: { orderBy: { requestedAt: "desc" }, take: 1 },
    },
  });
  if (!booking) throw new Error("NOT_FOUND");
  const registrations = await Promise.all(
    booking.attendees.map(async (attendee) => ({
      id: attendee.id,
      name: `${attendee.firstName} ${attendee.lastName}`.trim(),
      isOwn: attendee.userId === userId,
      complete: (
        await getAttendeeReadiness(
          attendee,
          getRetreatEventCapabilities(booking.retreatDate.eventKind).requiresPracticalRegistration
        )
      ).complete,
    }))
  );

  return {
    registrations,
    id: booking.id,
    retreatDateId: booking.retreatDate.id,
    retreatSlug: booking.retreatDate.retreatSlug,
    retreatTitle: booking.retreatDate.retreatTitleSnapshot,
    retreatType: booking.retreatDate.retreatType,
    eventKind: booking.retreatDate.eventKind,
    location: booking.retreatDate.retreatLocationSnapshot,
    startsAt: booking.retreatDate.startsAt.toISOString(),
    endsAt: booking.retreatDate.endsAt.toISOString(),
    bookingStatus: booking.bookingStatus,
    paymentStatus: booking.paymentStatus,
    totalPricePence: booking.totalPricePence,
    depositPaidPence: booking.depositPaidPence,
    balanceAmountPence: booking.paymentStatus === "paid_in_full" ? 0 : booking.balanceAmountPence,
    balanceDueAt: booking.balanceDueAt?.toISOString() || null,
    refundNotes: bookedStirlingTerms(booking)?.notice,
    roomType: booking.roomOptionLabelSnapshot || booking.roomType,
    attendeeCount: booking.attendeeCount,
    addons: booking.items.flatMap((item) =>
      item.addon
        ? [
            {
              id: item.addon.id,
              name: item.addon.name,
              quantity: item.quantity,
              totalPricePence: item.totalPricePence,
            },
          ]
        : []
    ),
    dietaryRequirements: booking.attendeeUserId === userId ? booking.dietaryRequirements : null,
    medicalConditions: booking.attendeeUserId === userId ? booking.medicalConditions : null,
    mobilityNeeds: booking.attendeeUserId === userId ? booking.mobilityNeeds : null,
    liveRoomPrepared: booking.retreatDate.onlineRoomSetupStatus === "ready",
    onlineAccess: getRetreatEventCapabilities(booking.retreatDate.eventKind).usesLiveRoom
      ? await getRetreatOnlineAccessState(booking.id, userId)
      : null,
    emergencyContactName: booking.attendeeUserId === userId ? booking.emergencyContactName : "",
    emergencyContactPhone: booking.attendeeUserId === userId ? booking.emergencyContactPhone : "",
    secondaryGuest:
      booking.attendeeCount > 1
        ? (() => {
            const attendee = booking.attendees.find((entry) => !entry.isPrimary);
            // An address given by a guest who used a shared link stays private to them.
            const email =
              booking.guestTwoEmail || (attendee?.claimedAt ? "" : attendee?.email) || "";
            if (!attendee && !email) return null;
            return {
              firstName: attendee?.firstName || booking.guestTwoFirstName || "",
              lastName: attendee?.lastName || booking.guestTwoLastName || "",
              email,
              dietaryRequirements: null,
              status: attendee?.status || "pending_claim",
            };
          })()
        : null,
    canPayBalance:
      booking.purchaserUserId === userId &&
      booking.paymentStatus !== "paid_in_full" &&
      booking.balanceAmountPence > 0,
    canRequestCancellation:
      booking.purchaserUserId === userId &&
      ACTIVE_RETREAT_BOOKING_STATUSES.includes(booking.bookingStatus) &&
      booking.retreatDate.startsAt > new Date() &&
      !booking.cancellationRequests.some((request) =>
        OPEN_RETREAT_CANCELLATION_STATUSES.includes(request.status)
      ),
    latestCancellation: serializeCancellationRequest(booking.cancellationRequests[0] || null),
  };
}

export async function updateMyRetreatSecondaryGuest(input: {
  userId: string;
  bookingId: string;
  firstName: string;
  lastName: string;
  email: string;
  dietaryRequirements?: string;
}) {
  const firstName = normalizeText(input.firstName, 80);
  const lastName = normalizeText(input.lastName, 80);
  const email = normalizeEmail(input.email);
  if (!firstName || !lastName || !email || !email.includes("@")) {
    throw new Error("INVALID_SECONDARY_GUEST");
  }

  await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-booking:${input.bookingId}`);
    const booking = await tx.retreatBooking.findFirst({
      where: { id: input.bookingId, purchaserUserId: input.userId },
      include: { attendees: true, retreatDate: true },
    });
    if (!booking) throw new Error("NOT_FOUND");
    if (normalizeEmail(booking.attendeeEmail) === email) throw new Error("INVALID_SECONDARY_GUEST");
    if (
      booking.attendeeCount < 2 ||
      !ACTIVE_RETREAT_BOOKING_STATUSES.includes(booking.bookingStatus) ||
      booking.retreatDate.startsAt <= new Date()
    ) {
      throw new Error("SECONDARY_GUEST_LOCKED");
    }

    const attendee = booking.attendees.find((entry) => !entry.isPrimary);
    if (attendee?.status === "claimed") {
      throw new Error("SECONDARY_GUEST_ALREADY_CLAIMED");
    }

    const invitationDelivery = (
      booking.paymentPlanSnapshotJson as { invitationDelivery?: string } | null
    )?.invitationDelivery;
    await tx.retreatBooking.update({
      where: { id: booking.id },
      data: {
        guestTwoFirstName: firstName,
        guestTwoLastName: lastName,
        guestTwoEmail: email,
        // Giving us an address means we email the guest instead of sending a link to share.
        ...(invitationDelivery === "buyer"
          ? {
              paymentPlanSnapshotJson: {
                ...(booking.paymentPlanSnapshotJson as Prisma.JsonObject),
                invitationDelivery: "recipient",
              },
            }
          : {}),
      },
    });

    if (attendee) {
      const updated = await tx.retreatAttendee.updateMany({
        where: { id: attendee.id, status: "pending_claim", userId: null },
        data: {
          firstName,
          lastName,
          displayName: `${firstName} ${lastName}`.trim(),
          email,
          ...(attendee.email !== email
            ? { invitationQueuedAt: null, claimToken: createBalanceToken() }
            : {}),
        },
      });
      if (!updated.count) throw new Error("SECONDARY_GUEST_ALREADY_CLAIMED");
    } else {
      await tx.retreatAttendee.create({
        data: {
          bookingId: booking.id,
          firstName,
          lastName,
          displayName: `${firstName} ${lastName}`.trim(),
          email,
          isPrimary: false,
          isPurchaser: false,
          status: "pending_claim",
          claimToken: createBalanceToken(),
        },
      });
    }
  });

  await inviteRetreatBookingAttendees(input.bookingId);
  return getMyRetreatBookingDetail(input.userId, input.bookingId);
}

function serializeCancellationRequest(
  request: {
    id: string;
    status: RetreatCancellationStatus;
    reason: string | null;
    policySnapshotJson?: unknown;
    refundableAmountPence: number;
    adminDecisionReason: string | null;
    requestedAt: Date;
    completedAt: Date | null;
  } | null
) {
  if (!request) return null;
  return {
    id: request.id,
    status: request.status,
    reason: request.reason,
    manualReview: needsRefundReview(request),
    refundableAmountPence: request.refundableAmountPence,
    adminDecisionReason: request.adminDecisionReason,
    requestedAt: request.requestedAt.toISOString(),
    completedAt: request.completedAt?.toISOString() || null,
  };
}

async function sendRetreatCancellationCustomerEmail(input: {
  booking: {
    id: string;
    purchaserFirstName: string;
    purchaserEmail: string;
    currency: string;
    retreatDate: {
      retreatSlug: string;
      retreatTitleSnapshot: string;
      startsAt: Date;
      endsAt: Date;
    };
  };
  request: {
    status: RetreatCancellationStatus;
    reason: string | null;
    policySnapshotJson?: unknown;
    refundableAmountPence: number;
    adminDecisionReason: string | null;
  };
}) {
  const refundLabel = needsRefundReview(input.request)
    ? "Pending manual review"
    : formatCurrency(input.request.refundableAmountPence, input.booking.currency);
  const emailStatus =
    input.request.status === RetreatCancellationStatus.rejected
      ? "rejected"
      : input.request.status === RetreatCancellationStatus.completed
        ? "approved"
        : "requested";
  const dashboardUrl = buildAbsoluteUrl(`/dashboard/retreats/${input.booking.id}`);
  await sendPostmarkReactEmail({
    to: input.booking.purchaserEmail,
    subject:
      emailStatus === "requested"
        ? `${input.booking.retreatDate.retreatTitleSnapshot}: cancellation request received`
        : emailStatus === "approved"
          ? `${input.booking.retreatDate.retreatTitleSnapshot}: cancellation complete`
          : `${input.booking.retreatDate.retreatTitleSnapshot}: cancellation request update`,
    react: RetreatCancellationEmail({
      firstName: input.booking.purchaserFirstName,
      retreatName: input.booking.retreatDate.retreatTitleSnapshot,
      retreatDates: formatDateRange(
        input.booking.retreatDate.startsAt,
        input.booking.retreatDate.endsAt
      ),
      status: emailStatus,
      refundableAmount: refundLabel,
      dashboardUrl,
      reason: input.request.reason,
      decisionReason: input.request.adminDecisionReason,
    }),
    textBody: `${input.booking.retreatDate.retreatTitleSnapshot}: cancellation request ${emailStatus}. Refund under the booking terms: ${refundLabel}. View your booking: ${dashboardUrl}`,
    tag: `retreat-cancellation-${emailStatus}`,
    templateKey: `retreat-cancellation-${emailStatus}`,
    metadata: {
      bookingId: input.booking.id,
      retreatSlug: input.booking.retreatDate.retreatSlug,
    },
    dispatchMode: "immediate_best_effort",
  });
}

export async function requestRetreatCancellation(input: {
  bookingId: string;
  userId: string;
  userEmail: string;
  reason?: string | null;
}) {
  const requestedAt = new Date();
  const reason = normalizeText(input.reason || "", 2000) || null;
  const result = await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-cancellation:${input.bookingId}`);
    const booking = await tx.retreatBooking.findFirst({
      where: {
        id: input.bookingId,
        purchaserUserId: input.userId,
      },
      include: {
        retreatDate: true,
        items: { where: { itemType: RetreatBookingItemType.addon } },
        cancellationRequests: { orderBy: { requestedAt: "desc" }, take: 1 },
        refunds: { where: bookingRefunds },
      },
    });
    if (!booking) throw new Error("NOT_FOUND");
    if (!ACTIVE_RETREAT_BOOKING_STATUSES.includes(booking.bookingStatus)) {
      throw new Error("CANCELLATION_NOT_AVAILABLE");
    }
    if (booking.retreatDate.startsAt <= requestedAt) {
      throw new Error("RETREAT_ALREADY_STARTED");
    }

    const latestRequest = booking.cancellationRequests[0];
    if (latestRequest && OPEN_RETREAT_CANCELLATION_STATUSES.includes(latestRequest.status)) {
      return { booking, request: latestRequest, created: false };
    }

    const alreadyRefundedPence = booking.refunds.reduce(
      (sum, refund) => sum + refund.amountPence,
      0
    );
    const actualPaidPence = Math.max(
      booking.depositPaidPence + booking.balancePaidPence - alreadyRefundedPence,
      0
    );
    const terms = bookedStirlingTerms(booking);
    const exception = terms
      ? stirlingRefund(
          terms,
          requestedAt,
          booking.totalPricePence -
            booking.items.reduce((sum, item) => sum + item.totalPricePence, 0),
          actualPaidPence,
          alreadyRefundedPence
        )
      : undefined;
    const refundableAmountPence =
      exception?.refundableAmountPence ??
      calculateRetreatRefund({
        actualPaidPence,
        nonRefundableAmountPence: Math.min(booking.nonRefundableAmountPence, actualPaidPence),
        startsAt: booking.retreatDate.startsAt,
        requestedAt,
        retreatType: booking.retreatDate.retreatType as RetreatType,
      });
    const policySnapshot = {
      ...(exception ??
        getRetreatRefundPolicySnapshot({
          retreatType: booking.retreatDate.retreatType as RetreatType,
          totalPence: booking.totalPricePence,
          depositPence: booking.depositAmountPence,
          startsAt: booking.retreatDate.startsAt,
        })),
      requestedAt: requestedAt.toISOString(),
      actualPaidPence,
      refundableAmountPence,
      currency: booking.currency,
    };
    const request = await tx.retreatCancellationRequest.create({
      data: {
        bookingId: booking.id,
        requestedByUserId: input.userId,
        requestedByEmail: normalizeEmail(input.userEmail) || booking.purchaserEmail,
        reason,
        refundableAmountPence,
        policySnapshotJson: policySnapshot,
      },
    });
    return { booking, request, created: true };
  });

  if (result.created) {
    const refundLabel = needsRefundReview(result.request)
      ? "Manual review required"
      : formatCurrency(result.request.refundableAmountPence, result.booking.currency);
    await Promise.all([
      sendRetreatCancellationCustomerEmail({ booking: result.booking, request: result.request }),
      sendRetreatOperationalEmail({
        subject: `Cancellation request: ${result.booking.retreatDate.retreatTitleSnapshot}`,
        react: RetreatCancellationAdminEmail({
          customerName:
            `${result.booking.purchaserFirstName} ${result.booking.purchaserLastName}`.trim(),
          customerEmail: result.booking.purchaserEmail,
          retreatName: result.booking.retreatDate.retreatTitleSnapshot,
          retreatDates: formatDateRange(
            result.booking.retreatDate.startsAt,
            result.booking.retreatDate.endsAt
          ),
          refundableAmount: refundLabel,
          reason: result.request.reason,
          adminUrl: buildAbsoluteUrl(`/admin/retreats/${result.booking.retreatDateId}`),
        }),
        textBody: `${result.booking.purchaserEmail} requested cancellation of ${result.booking.retreatDate.retreatTitleSnapshot}. Calculated refund: ${refundLabel}. Review: ${buildAbsoluteUrl(`/admin/retreats/${result.booking.retreatDateId}`)}`,
        tag: "retreat-cancellation-admin",
        templateKey: "retreat-cancellation-admin",
        metadata: { bookingId: result.booking.id, requestId: result.request.id },
        dispatchMode: "immediate_best_effort",
      }),
    ]).catch((error) => {
      console.error("Failed to send retreat cancellation request email", error);
    });
  }

  return serializeCancellationRequest(result.request);
}

export async function rejectRetreatCancellation(input: {
  requestId: string;
  actorUserId: string;
  reason: string;
}) {
  const reason = normalizeText(input.reason, 2000);
  if (!reason) throw new Error("DECISION_REASON_REQUIRED");
  const result = await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-cancellation-request:${input.requestId}`);
    const request = await tx.retreatCancellationRequest.findUnique({
      where: { id: input.requestId },
      include: { booking: { include: { retreatDate: true } } },
    });
    if (!request) throw new Error("NOT_FOUND");
    if (request.status === RetreatCancellationStatus.rejected) return request;
    if (request.status !== RetreatCancellationStatus.requested) {
      throw new Error("CANCELLATION_ALREADY_DECIDED");
    }
    return tx.retreatCancellationRequest.update({
      where: { id: request.id },
      data: {
        status: RetreatCancellationStatus.rejected,
        adminDecisionReason: reason,
        reviewedByUserId: input.actorUserId,
        reviewedAt: new Date(),
      },
      include: { booking: { include: { retreatDate: true } } },
    });
  });
  await Promise.all([
    sendRetreatCancellationCustomerEmail({ booking: result.booking, request: result }),
    createAdminActionLog({
      actorUserId: input.actorUserId,
      actionType: "retreat_cancellation_rejected",
      targetType: "retreat_booking",
      targetId: result.bookingId,
      reason,
      metadataJson: { cancellationRequestId: result.id },
    }),
  ]);
  return result;
}

export async function approveRetreatCancellation(input: {
  reviewedAmountPence?: unknown;
  requestId: string;
  actorUserId: string;
  reason?: string | null;
}) {
  const decisionReason = normalizeText(input.reason || "", 2000) || null;
  const claimed = await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-cancellation-request:${input.requestId}`);
    const request = await tx.retreatCancellationRequest.findUnique({
      where: { id: input.requestId },
      include: {
        booking: {
          include: {
            retreatDate: true,
            giftPurchase: true,
            instalments: { orderBy: { sequence: "desc" } },
            refunds: { where: bookingRefunds },
          },
        },
        refunds: { orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    if (!request) throw new Error("NOT_FOUND");
    if (request.status === RetreatCancellationStatus.completed) return { request, complete: true };
    if (!APPROVABLE_RETREAT_CANCELLATION_STATUSES.includes(request.status)) {
      throw new Error("CANCELLATION_ALREADY_DECIDED");
    }
    const refundableAmountPence = needsRefundReview(request)
      ? reviewedRefund(
          input.reviewedAmountPence,
          request.refundableAmountPence,
          request.booking.depositPaidPence +
            request.booking.balancePaidPence -
            request.booking.refunds.reduce((sum, refund) => sum + refund.amountPence, 0)
        )
      : request.refundableAmountPence;
    const refund = request.refunds[0]
      ? await tx.retreatRefund.update({
          where: { id: request.refunds[0].id },
          data: { status: RetreatRefundStatus.processing, failureReason: null },
        })
      : await tx.retreatRefund.create({
          data: {
            bookingId: request.bookingId,
            cancellationRequestId: request.id,
            amountPence: refundableAmountPence,
            currency: request.booking.currency,
            status: RetreatRefundStatus.processing,
            initiatedByUserId: input.actorUserId,
          },
        });
    const updatedRequest = await tx.retreatCancellationRequest.update({
      where: { id: request.id },
      data: {
        status: RetreatCancellationStatus.processing,
        refundableAmountPence,
        adminDecisionReason: decisionReason,
        reviewedByUserId: input.actorUserId,
        reviewedAt: new Date(),
      },
    });
    return { request: { ...request, ...updatedRequest, refunds: [refund] }, complete: false };
  });

  if (claimed.complete) return claimed.request;
  const { request } = claimed;
  const booking = request.booking;
  const refundRecord = request.refunds[0];
  const alreadyRefundedPence = booking.refunds.reduce((sum, refund) => sum + refund.amountPence, 0);
  const actualPaidPence = booking.giftPurchase
    ? Math.max(
        booking.giftPurchase.totalPaidPence -
          Math.max(booking.giftPurchase.refundedAmountPence, alreadyRefundedPence),
        0
      )
    : Math.max(booking.depositPaidPence + booking.balancePaidPence - alreadyRefundedPence, 0);
  const targetRefundPence = Math.min(request.refundableAmountPence, actualPaidPence);

  try {
    const paymentSources: Array<{ paymentIntentId: string; amountPence: number }> = [];
    const seenPaymentIntents = new Set<string>();
    for (const instalment of booking.instalments) {
      if (
        instalment.status === RetreatInstalmentStatus.paid &&
        instalment.stripePaymentIntentId &&
        !seenPaymentIntents.has(instalment.stripePaymentIntentId)
      ) {
        seenPaymentIntents.add(instalment.stripePaymentIntentId);
        paymentSources.push({
          paymentIntentId: instalment.stripePaymentIntentId,
          amountPence: instalment.amountPence,
        });
      }
    }
    const fallbackSources = [
      {
        paymentIntentId: booking.giftPurchase?.stripePaymentIntentId,
        amountPence: booking.giftPurchase
          ? Math.max(
              booking.giftPurchase.totalPaidPence - booking.giftPurchase.refundedAmountPence,
              0
            )
          : 0,
      },
      {
        paymentIntentId: booking.stripeBalancePaymentIntentId,
        amountPence: booking.balancePaidPence,
      },
      {
        paymentIntentId: booking.stripeDepositPaymentIntentId,
        amountPence: booking.depositPaidPence,
      },
    ];
    for (const source of fallbackSources) {
      if (
        source.paymentIntentId &&
        source.amountPence > 0 &&
        !seenPaymentIntents.has(source.paymentIntentId)
      ) {
        seenPaymentIntents.add(source.paymentIntentId);
        paymentSources.push({
          paymentIntentId: source.paymentIntentId,
          amountPence: source.amountPence,
        });
      }
    }
    if (targetRefundPence > 0 && paymentSources.length === 0) {
      throw new Error("RETREAT_PAYMENT_INTENT_MISSING");
    }

    let remainingPence = targetRefundPence;
    const stripeRefunds: Array<{ id: string; amountPence: number; status: string | null }> = [];
    const stripe = getStripeClient();
    for (const source of paymentSources) {
      if (remainingPence <= 0) break;
      const amountPence = Math.min(source.amountPence, remainingPence);
      const stripeRefund = await stripe.refunds.create(
        {
          payment_intent: source.paymentIntentId,
          amount: amountPence,
          reason: "requested_by_customer",
          metadata: {
            bookingId: booking.id,
            cancellationRequestId: request.id,
            retreatDateId: booking.retreatDateId,
            retreatRefundId: refundRecord.id,
          },
        },
        { idempotencyKey: `retreat-cancellation-${request.id}-${source.paymentIntentId}` }
      );
      stripeRefunds.push({
        id: stripeRefund.id,
        amountPence,
        status: stripeRefund.status || null,
      });
      remainingPence -= amountPence;
    }
    if (remainingPence > 0) throw new Error("RETREAT_REFUND_SOURCE_INSUFFICIENT");

    const completedAt = new Date();
    const refundCompleted =
      stripeRefunds.length === 0 || stripeRefunds.every((refund) => refund.status === "succeeded");
    const fullRefund = targetRefundPence > 0 && targetRefundPence >= actualPaidPence;
    const completed = await db.$transaction(async (tx) => {
      await lockRetreatResource(tx, `retreat-cancellation-request:${request.id}`);
      await tx.retreatRefund.update({
        where: { id: refundRecord.id },
        data: {
          status: refundCompleted ? RetreatRefundStatus.succeeded : RetreatRefundStatus.processing,
          stripeRefundIdsJson: stripeRefunds,
          completedAt: refundCompleted ? completedAt : null,
        },
      });
      await tx.retreatBookingInstalment.updateMany({
        where: { bookingId: booking.id, status: RetreatInstalmentStatus.pending },
        data: { status: RetreatInstalmentStatus.cancelled },
      });
      await tx.retreatOnlineAccessEntitlement.updateMany({
        where: { bookingId: booking.id },
        data: { liveAccessEnabled: false, replayAccessEnabled: false },
      });
      await tx.retreatBooking.update({
        where: { id: booking.id },
        data: {
          bookingStatus: fullRefund
            ? RetreatBookingStatus.refunded
            : RetreatBookingStatus.cancelled,
          paymentStatus: fullRefund
            ? RetreatPaymentStatus.refunded
            : targetRefundPence > 0
              ? RetreatPaymentStatus.partially_refunded
              : booking.paymentStatus,
          cancelledAt: completedAt,
        },
      });
      if (booking.giftPurchaseId && booking.giftPurchase) {
        await tx.giftPurchase.update({
          where: { id: booking.giftPurchaseId },
          data: {
            status: fullRefund ? GiftPurchaseStatus.refunded : GiftPurchaseStatus.cancelled,
            refundedAmountPence: targetRefundPence,
            stripeRefundId: stripeRefunds[0]?.id || booking.giftPurchase.stripeRefundId,
            refundedAt: refundCompleted ? completedAt : null,
          },
        });
      }
      return tx.retreatCancellationRequest.update({
        where: { id: request.id },
        data: {
          status: refundCompleted
            ? RetreatCancellationStatus.completed
            : RetreatCancellationStatus.processing,
          completedAt: refundCompleted ? completedAt : null,
        },
        include: { booking: { include: { retreatDate: true } } },
      });
    });
    await releaseRoomUnitForBooking(booking.id);
    await Promise.all([
      ...(refundCompleted
        ? [sendRetreatCancellationCustomerEmail({ booking: completed.booking, request: completed })]
        : []),
      createAdminActionLog({
        actorUserId: input.actorUserId,
        actionType: "retreat_cancellation_approved",
        targetType: "retreat_booking",
        targetId: booking.id,
        reason: decisionReason,
        metadataJson: {
          cancellationRequestId: request.id,
          refundId: refundRecord.id,
          refundedAmountPence: targetRefundPence,
          stripeRefundIds: stripeRefunds.map((refund) => refund.id),
        },
      }),
    ]);
    return completed;
  } catch (error) {
    const failureReason = error instanceof Error ? error.message : "RETREAT_REFUND_FAILED";
    await db.$transaction([
      db.retreatRefund.update({
        where: { id: refundRecord.id },
        data: { status: RetreatRefundStatus.failed, failureReason },
      }),
      db.retreatCancellationRequest.update({
        where: { id: request.id },
        data: { status: RetreatCancellationStatus.failed },
      }),
    ]);
    throw error;
  }
}

type StoredStripeRefund = {
  id: string;
  amountPence: number;
  status: string | null;
};

function parseStoredStripeRefunds(value: Prisma.JsonValue | null): StoredStripeRefund[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const id = "id" in item && typeof item.id === "string" ? item.id : "";
    const amountPence =
      "amountPence" in item && typeof item.amountPence === "number" ? item.amountPence : 0;
    const status = "status" in item && typeof item.status === "string" ? item.status : null;
    return id ? [{ id, amountPence, status }] : [];
  });
}

export async function processRetreatRefundUpdated(refund: Stripe.Refund) {
  if (await processUnappliedRefundUpdated(refund)) return true;
  const retreatRefundId = refund.metadata?.retreatRefundId || null;
  let record = retreatRefundId
    ? await db.retreatRefund.findUnique({
        where: { id: retreatRefundId },
        include: {
          cancellationRequest: true,
          booking: { include: { retreatDate: true, giftPurchase: true } },
        },
      })
    : null;

  if (!record) {
    const candidates = await db.retreatRefund.findMany({
      where: { status: RetreatRefundStatus.processing, cancellationRequestId: { not: null } },
      include: {
        cancellationRequest: true,
        booking: { include: { retreatDate: true, giftPurchase: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    record =
      candidates.find((candidate) =>
        parseStoredStripeRefunds(candidate.stripeRefundIdsJson).some(
          (storedRefund) => storedRefund.id === refund.id
        )
      ) || null;
  }
  if (!record) return false;

  const storedRefunds = parseStoredStripeRefunds(record.stripeRefundIdsJson).map((storedRefund) =>
    storedRefund.id === refund.id
      ? { ...storedRefund, status: refund.status || null }
      : storedRefund
  );
  const failed = storedRefunds.some((item) =>
    ["failed", "canceled", "requires_action"].includes(item.status || "")
  );
  const succeeded =
    storedRefunds.length > 0 && storedRefunds.every((item) => item.status === "succeeded");
  const completedAt = succeeded ? new Date() : null;

  const updated = await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-refund:${record.id}`);
    await tx.retreatRefund.update({
      where: { id: record.id },
      data: {
        stripeRefundIdsJson: storedRefunds,
        status: failed
          ? RetreatRefundStatus.failed
          : succeeded
            ? RetreatRefundStatus.succeeded
            : RetreatRefundStatus.processing,
        failureReason: failed ? refund.failure_reason || `Stripe refund ${refund.status}` : null,
        completedAt,
      },
    });
    if (record.booking.giftPurchaseId && record.booking.giftPurchase) {
      await tx.giftPurchase.update({
        where: { id: record.booking.giftPurchaseId },
        data: {
          status: failed
            ? GiftPurchaseStatus.cancelled
            : succeeded
              ? GiftPurchaseStatus.refunded
              : GiftPurchaseStatus.cancelled,
          refundedAmountPence: record.amountPence,
          stripeRefundId: storedRefunds[0]?.id || record.booking.giftPurchase.stripeRefundId,
          refundedAt: completedAt,
        },
      });
    }
    if (!record.cancellationRequestId) return null;
    return tx.retreatCancellationRequest.update({
      where: { id: record.cancellationRequestId },
      data: {
        status: failed
          ? RetreatCancellationStatus.failed
          : succeeded
            ? RetreatCancellationStatus.completed
            : RetreatCancellationStatus.processing,
        completedAt,
      },
      include: { booking: { include: { retreatDate: true } } },
    });
  });

  if (succeeded && updated) {
    await sendRetreatCancellationCustomerEmail({ booking: updated.booking, request: updated });
  }
  return true;
}

async function getRetreatOnlineAccessState(bookingId: string, userId: string) {
  const [entitlement, replayAsset] = await Promise.all([
    db.retreatOnlineAccessEntitlement.findFirst({
      where: { bookingId, userId },
      orderBy: { createdAt: "asc" },
    }),
    db.replayAsset.findFirst({
      where: {
        retreatDate: { bookings: { some: { id: bookingId } } },
        resourceType: "retreat_date",
        status: "ready",
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    }),
  ]);
  if (!entitlement) {
    return {
      entitled: false,
      liveAccessEnabled: false,
      liveAccessStartsAt: null,
      liveAccessEndsAt: null,
      replayAccessEnabled: false,
      replayAvailableAt: null,
      replayExpiresAt: null,
      replayAssetId: null,
    };
  }
  return {
    entitled: true,
    liveAccessEnabled: entitlement.liveAccessEnabled,
    liveAccessStartsAt: entitlement.liveAccessStartsAt?.toISOString() || null,
    liveAccessEndsAt: entitlement.liveAccessEndsAt?.toISOString() || null,
    replayAccessEnabled: entitlement.replayAccessEnabled,
    replayAvailableAt: entitlement.replayAvailableAt?.toISOString() || null,
    replayExpiresAt: entitlement.replayExpiresAt?.toISOString() || null,
    replayAssetId: entitlement.replayAccessEnabled ? replayAsset?.id || null : null,
  };
}

export async function getRetreatLiveRoomAccess(bookingId: string, userId: string) {
  const booking = await db.retreatBooking.findFirst({
    where: {
      id: bookingId,
      OR: [{ purchaserUserId: userId }, { attendeeUserId: userId }],
    },
    include: { retreatDate: true },
  });
  if (!booking) throw new Error("NOT_FOUND");
  if (booking.retreatDate.retreatType !== "online") throw new Error("NOT_ONLINE_RETREAT");
  if (!["deposit_paid", "partially_paid", "paid_in_full"].includes(booking.paymentStatus)) {
    throw new Error("PAYMENT_REQUIRED");
  }

  await ensureRetreatOnlineAccessEntitlement(booking.id);
  const entitlement = await db.retreatOnlineAccessEntitlement.findFirst({
    where: { bookingId: booking.id, userId, liveAccessEnabled: true },
    orderBy: { createdAt: "asc" },
  });
  if (!entitlement) throw new Error("FORBIDDEN");

  const now = new Date();
  if (entitlement.liveAccessStartsAt && now < entitlement.liveAccessStartsAt) {
    throw new Error("EARLY_JOIN_WINDOW");
  }
  const expiresAt = retreatRoomExpiresAt(booking.retreatDate.endsAt, entitlement.liveAccessEndsAt);
  if (now >= expiresAt) {
    throw new Error("ROOM_CLOSED");
  }

  const retreatDate = booking.retreatDate;
  if (!retreatDate.dailyRoomName || !retreatDate.dailyRoomUrl) {
    throw new Error("ROOM_NOT_READY");
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, name: true, email: true },
  });
  return {
    roomName: retreatDate.dailyRoomName,
    roomUrl: retreatDate.dailyRoomUrl,
    userName:
      [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() ||
      user?.name ||
      user?.email ||
      booking.attendeeEmail,
    expiresAt,
    chatEnabled: retreatDate.chatEnabled,
    defaultMicMuted: retreatDate.participantMicDefaultMuted,
    defaultCameraOff: retreatDate.participantCameraDefaultOff,
    isRecorded: retreatDate.isRecorded,
  };
}

export async function getAdminRetreatSummaries() {
  const retreatDates = await db.retreatDate.findMany({
    orderBy: { startsAt: "asc" },
    include: {
      bookings: true,
      roomOptions: { where: { active: true }, include: { ratePlans: { where: { active: true } } } },
    },
  });

  return retreatDates.map((date) => {
    const confirmed = date.bookings.filter((booking) =>
      ["deposit_paid", "balance_due", "paid_in_full"].includes(booking.bookingStatus)
    );
    const bookedSpaces = confirmed.reduce(
      (sum, booking) => sum + Math.max(booking.attendeeCount || booking.guestsIncluded || 1, 1),
      0
    );
    const revenuePence = date.bookings.reduce(
      (sum, booking) => sum + booking.depositPaidPence + booking.balancePaidPence,
      0
    );

    const ratePlans = date.roomOptions.flatMap((roomOption) =>
      roomOption.ratePlans.length
        ? roomOption.ratePlans
        : [
            {
              guestCount: roomOption.guestsIncluded,
              totalPricePence: roomOption.pricePence,
              earlyBirdPricePence: null,
              earlyBirdEndsAt: null,
            },
          ]
    );
    const priceSummary = getRetreatRatePriceSummary(ratePlans, date.pricePence);
    const normalPrices = ratePlans.map((ratePlan) => ratePlan.totalPricePence);
    const activeEarlyBirdPrices = ratePlans
      .filter(
        (ratePlan) =>
          ratePlan.earlyBirdEndsAt &&
          ratePlan.earlyBirdEndsAt.getTime() > Date.now() &&
          typeof ratePlan.earlyBirdPricePence === "number" &&
          ratePlan.earlyBirdPricePence < ratePlan.totalPricePence
      )
      .map((ratePlan) => ratePlan.earlyBirdPricePence)
      .filter((price): price is number => typeof price === "number");

    return {
      id: date.id,
      retreatSlug: date.retreatSlug,
      title: date.retreatTitleSnapshot,
      location: date.retreatLocationSnapshot,
      timezone: date.timezone,
      startDate: date.startsAt.toISOString(),
      endDate: date.endsAt.toISOString(),
      status: date.status,
      retreatType: date.retreatType,
      eventKind: date.eventKind,
      bookedSpaces,
      totalSpaces: date.capacity,
      revenuePence,
      currentPricePence: priceSummary.lowestPricePence,
      priceVaries: priceSummary.isFromPrice,
      earlyBirdPricePence:
        activeEarlyBirdPrices.length > 0
          ? Math.min(...activeEarlyBirdPrices)
          : normalPrices.length > 0
            ? Math.min(...normalPrices)
            : date.pricePence,
      normalPricePence: normalPrices.length > 0 ? Math.min(...normalPrices) : date.pricePence,
    };
  });
}

export async function getAdminRetreatTemplates() {
  const [templates, venues, latestDates, venueProfiles] = await Promise.all([
    getRetreatTemplates(),
    getRetreatVenues(),
    db.retreatDate.findMany({
      orderBy: { startsAt: "desc" },
      include: {
        roomOptions: { include: { ratePlans: { where: { active: true } } } },
        depositRules: { where: { active: true }, orderBy: { createdAt: "desc" } },
      },
    }),
    db.retreatVenueProfile.findMany({
      where: { roomGroups: { some: { active: true } } },
      select: { contentfulVenueId: true },
    }),
  ]);
  const configuredVenueIds = new Set(venueProfiles.map((profile) => profile.contentfulVenueId));
  const latestDateBySlug = new Map<string, (typeof latestDates)[number]>();
  for (const date of latestDates) {
    if (!latestDateBySlug.has(date.retreatSlug)) latestDateBySlug.set(date.retreatSlug, date);
  }

  return templates.map((template) => {
    const sourceDate = latestDateBySlug.get(template.slug);
    const venue = getTemplateVenue(template, venues);
    const retreatType =
      template.deliveryMode === "online_live" ||
      template.deliveryMode === "online_on_demand" ||
      template.experienceType === "online_workshop"
        ? ("online" as const)
        : ("in_person" as const);
    const rates = sourceDate?.roomOptions.flatMap((option) => option.ratePlans) || [];
    const prices = rates.map((rate) => rate.totalPricePence);
    const depositRule = sourceDate?.depositRules[0];

    return {
      slug: template.slug,
      title: template.title,
      location:
        venue?.displayLocation ||
        venue?.name ||
        sourceDate?.retreatLocationSnapshot ||
        (retreatType === "online" ? "Online (live through this website)" : "To be confirmed"),
      venueId: venue?.id || null,
      venueSlug: venue?.slug || null,
      venueRoomsConfigured:
        retreatType === "online" || Boolean(venue?.id && configuredVenueIds.has(venue.id)),
      previousDate: sourceDate
        ? { id: sourceDate.id, startsAt: sourceDate.startsAt.toISOString() }
        : null,
      retreatType,
      capacity: sourceDate?.capacity || (retreatType === "online" ? 30 : 10),
      pricePence: prices.length > 0 ? Math.min(...prices) : sourceDate?.pricePence || 0,
      paymentPolicy:
        retreatType === "online" || depositRule?.depositType === RetreatDepositType.full_payment
          ? ("full_payment" as const)
          : ("deposit" as const),
    };
  });
}

export type AdminRetreatVenueRoomGroupInput = {
  id?: string;
  name: string;
  description?: string | null;
  quantity: number;
  capacityPerRoom: number;
  bedSetup: string;
  bathroomType?: string | null;
  allowShared: boolean;
  privateGuestCounts: number[];
  roomNames: string[];
};

function readPrivateGuestCounts(value: unknown) {
  return Array.isArray(value)
    ? value
        .filter((count): count is number => typeof count === "number" && Number.isInteger(count))
        .sort((a, b) => a - b)
    : [];
}

export async function getAdminRetreatVenues() {
  const [venues, profiles] = await Promise.all([
    getRetreatVenues(),
    db.retreatVenueProfile.findMany({
      include: {
        roomGroups: {
          where: { active: true },
          orderBy: { displayOrder: "asc" },
          include: { roomTemplates: { orderBy: { displayOrder: "asc" } } },
        },
      },
    }),
  ]);
  const profileByContentfulId = new Map(
    profiles.map((profile) => [profile.contentfulVenueId, profile] as const)
  );

  return venues
    .filter(
      (venue): venue is RetreatVenueContent & { id: string } =>
        Boolean(venue.id) && venue.slug !== "online"
    )
    .map((venue) => {
      const profile = profileByContentfulId.get(venue.id);
      return {
        contentfulVenueId: venue.id,
        venueSlug: venue.slug,
        name: venue.name,
        displayLocation: venue.displayLocation,
        configured: Boolean(profile?.roomGroups.length),
        roomGroups:
          profile?.roomGroups.map((group) => ({
            id: group.id,
            name: group.name,
            description: group.description || "",
            quantity: group.quantity,
            capacityPerRoom: group.capacityPerRoom,
            bedSetup: group.bedSetup,
            bathroomType: group.bathroomType,
            allowShared: group.allowShared,
            privateGuestCounts: readPrivateGuestCounts(group.privateGuestCountsJson),
            roomNames: group.roomTemplates.map((room) => room.label),
          })) || [],
      };
    });
}

export async function updateAdminRetreatVenueRooms(
  contentfulVenueId: string,
  roomGroups: AdminRetreatVenueRoomGroupInput[]
) {
  const venues = await getRetreatVenues();
  const venue = venues.find((candidate) => candidate.id === contentfulVenueId);
  if (!venue) throw new Error("RETREAT_VENUE_NOT_FOUND");
  const supportedBedSetups = new Set([
    "fixed_double",
    "fixed_twin",
    "convertible_double_twin",
    "single",
    "bunk_or_dorm",
    "other",
  ]);
  const groupIds = roomGroups.flatMap((group) => (group.id ? [group.id] : []));
  const normalizedGroupNames = roomGroups.map((group) => group.name.trim().toLowerCase());
  const normalizedRoomNames = roomGroups.flatMap((group) =>
    group.roomNames.map((name) => name.trim().toLowerCase()).filter(Boolean)
  );
  if (
    roomGroups.length === 0 ||
    new Set(groupIds).size !== groupIds.length ||
    new Set(normalizedGroupNames).size !== normalizedGroupNames.length ||
    new Set(normalizedRoomNames).size !== normalizedRoomNames.length ||
    roomGroups.some((group) => {
      const privateGuestCounts = [...new Set(group.privateGuestCounts)];
      return (
        !group.name.trim() ||
        !supportedBedSetups.has(group.bedSetup) ||
        (group.bathroomType != null && !["private", "shared"].includes(group.bathroomType)) ||
        !Number.isInteger(group.quantity) ||
        group.quantity < 1 ||
        group.quantity > 100 ||
        !Number.isInteger(group.capacityPerRoom) ||
        group.capacityPerRoom < 1 ||
        group.capacityPerRoom > 20 ||
        (group.allowShared &&
          (group.capacityPerRoom < 2 ||
            group.bedSetup === "fixed_double" ||
            group.bedSetup === "single")) ||
        (!group.allowShared && privateGuestCounts.length === 0) ||
        privateGuestCounts.some(
          (count) => !Number.isInteger(count) || count < 1 || count > group.capacityPerRoom
        ) ||
        group.roomNames.length > group.quantity ||
        new Set(group.roomNames.map((name) => name.trim().toLowerCase()).filter(Boolean)).size !==
          group.roomNames.map((name) => name.trim()).filter(Boolean).length
      );
    })
  ) {
    throw new Error("INVALID_RETREAT_VENUE_ROOMS");
  }

  await db.$transaction(async (tx) => {
    const profile = await tx.retreatVenueProfile.upsert({
      where: { contentfulVenueId },
      create: {
        contentfulVenueId,
        venueSlug: venue.slug,
        name: venue.name,
      },
      update: { venueSlug: venue.slug, name: venue.name },
    });
    const existingGroups = await tx.retreatVenueRoomGroup.findMany({
      where: { venueProfileId: profile.id },
    });
    const retainedIds: string[] = [];
    for (const [groupIndex, group] of roomGroups.entries()) {
      const existingGroup = group.id
        ? existingGroups.find((candidate) => candidate.id === group.id)
        : existingGroups.find(
            (candidate) =>
              candidate.active && candidate.name.toLowerCase() === group.name.trim().toLowerCase()
          );
      const data = {
        venueProfileId: profile.id,
        name: group.name.trim(),
        description: normalizeText(group.description || "", 1000) || null,
        quantity: group.quantity,
        capacityPerRoom: group.capacityPerRoom,
        bedSetup: group.bedSetup.trim(),
        ...(group.bathroomType !== undefined ? { bathroomType: group.bathroomType } : {}),
        allowShared: group.allowShared,
        privateGuestCountsJson: [...new Set(group.privateGuestCounts)].sort((a, b) => a - b),
        displayOrder: groupIndex,
        active: true,
      };
      const createdGroup = existingGroup
        ? await tx.retreatVenueRoomGroup.update({ where: { id: existingGroup.id }, data })
        : await tx.retreatVenueRoomGroup.create({ data });
      retainedIds.push(createdGroup.id);
      await tx.retreatVenueRoomTemplate.deleteMany({ where: { roomGroupId: createdGroup.id } });
      for (let roomIndex = 0; roomIndex < group.quantity; roomIndex += 1) {
        const customName = group.roomNames[roomIndex]?.trim();
        await tx.retreatVenueRoomTemplate.create({
          data: {
            roomGroupId: createdGroup.id,
            label: customName || `${group.name.trim()} ${roomIndex + 1}`,
            displayOrder: roomIndex,
          },
        });
      }
    }
    // Existing date inventory keeps its source group when that group is retired.
    await tx.retreatVenueRoomGroup.updateMany({
      where: { venueProfileId: profile.id, id: { notIn: retainedIds } },
      data: { active: false },
    });
  });

  const venuesAfterUpdate = await getAdminRetreatVenues();
  return venuesAfterUpdate.find((candidate) => candidate.contentfulVenueId === contentfulVenueId)!;
}

export type CreateAdminRetreatDateInput = {
  copyFromDateId?: string | null;
  retreatSlug: string;
  title: string;
  location: string;
  retreatType: "in_person" | "online";
  eventKind?: RetreatEventKind;
  experienceId?: string | null;
  formatPresetId?: string | null;
  venueProfileId?: string | null;
  venueContentfulId?: string | null;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  pricePence: number;
  paymentPolicy: "deposit" | "full_payment";
  earlyBirdPricePence?: number | null;
  earlyBirdEndsAt?: Date | null;
};

function buildRetreatDateExternalId(input: CreateAdminRetreatDateInput) {
  const datePart = input.startsAt.toISOString().slice(0, 10);
  const slugPart = input.retreatSlug
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slugPart}-${datePart}-${Date.now()}`;
}

export async function createAdminRetreatDate(
  input: CreateAdminRetreatDateInput,
  transaction?: Prisma.TransactionClient
) {
  const client = transaction || db;
  if (input.endsAt <= input.startsAt) {
    throw new Error("INVALID_DATE_RANGE");
  }
  if (input.capacity < 1 || input.capacity > 200) {
    throw new Error("INVALID_CAPACITY");
  }
  if (input.pricePence < 0) {
    throw new Error("INVALID_PRICE");
  }
  if (input.earlyBirdPricePence !== undefined && input.earlyBirdPricePence !== null) {
    if (input.earlyBirdPricePence < 0 || input.earlyBirdPricePence >= input.pricePence) {
      throw new Error("INVALID_EARLY_BIRD");
    }
    if (!input.earlyBirdEndsAt || input.earlyBirdEndsAt <= new Date()) {
      throw new Error("INVALID_EARLY_BIRD");
    }
  }
  if (input.earlyBirdEndsAt && input.earlyBirdEndsAt >= input.startsAt) {
    throw new Error("INVALID_EARLY_BIRD");
  }

  const eventKind = input.eventKind || getDefaultEventKind(input.retreatType);
  const capabilities = getRetreatEventCapabilities(eventKind);
  const retreatType = getLegacyRetreatType(eventKind);
  if (input.retreatType !== retreatType) throw new Error("RETREAT_TYPE_MISMATCH");
  const experience = input.experienceId
    ? await getRetreatExperience(input.experienceId, client)
    : null;
  if (
    (input.experienceId && !experience) ||
    (experience && (experience.slug !== input.retreatSlug || experience.eventKind !== eventKind))
  ) {
    throw new Error("RETREAT_TYPE_MISMATCH");
  }
  const formatPresetId = input.formatPresetId || experience?.formatPresetId || null;
  const format = formatPresetId ? await getRetreatFormat(formatPresetId, client) : null;
  if (
    (formatPresetId && !format) ||
    (format && (!format.active || format.eventKind !== eventKind)) ||
    (experience?.formatPresetId && experience.formatPresetId !== formatPresetId)
  ) {
    throw new Error("RETREAT_TYPE_MISMATCH");
  }

  const venueProfile = capabilities.requiresVenue
    ? await (async () => {
        let venueProfileId =
          input.venueProfileId || format?.operationalDefaults.venueProfileId || null;
        if (transaction && !venueProfileId) throw new Error("RETREAT_VENUE_REQUIRED");
        if (!venueProfileId && input.venueContentfulId) {
          const venues = await getRetreatVenues();
          const venue = venues.find((candidate) => candidate.id === input.venueContentfulId);
          if (!venue?.id) throw new Error("RETREAT_VENUE_REQUIRED");
          venueProfileId = (
            await db.retreatVenueProfile.upsert({
              where: { contentfulVenueId: venue.id },
              create: {
                contentfulVenueId: venue.id,
                venueSlug: venue.slug,
                name: venue.name,
              },
              update: { venueSlug: venue.slug, name: venue.name },
              select: { id: true },
            })
          ).id;
        }
        if (!venueProfileId) {
          const [templates, venues] = await Promise.all([
            getRetreatTemplates(),
            getRetreatVenues(),
          ]);
          const template = templates.find((candidate) => candidate.slug === input.retreatSlug);
          const venue = template ? getTemplateVenue(template, venues) : undefined;
          if (venue?.id) {
            venueProfileId =
              (
                await db.retreatVenueProfile.findUnique({
                  where: { contentfulVenueId: venue.id },
                  select: { id: true },
                })
              )?.id || null;
          }
        }
        if (!venueProfileId) throw new Error("RETREAT_VENUE_REQUIRED");
        const profile = await client.retreatVenueProfile.findUnique({
          where: { id: venueProfileId },
          include: {
            roomGroups: {
              where: { active: true },
              orderBy: { displayOrder: "asc" },
              include: { roomTemplates: { orderBy: { displayOrder: "asc" } } },
            },
          },
        });
        if (!profile) throw new Error("RETREAT_VENUE_REQUIRED");
        if (capabilities.requiresAccommodation && !profile.roomGroups.length) {
          throw new Error("RETREAT_VENUE_ROOMS_REQUIRED");
        }
        return profile;
      })()
    : null;

  const sourceDate = input.copyFromDateId
    ? await client.retreatDate.findFirst({
        where: { id: input.copyFromDateId, retreatSlug: input.retreatSlug },
        orderBy: { startsAt: "desc" },
        include: {
          inventoryPools: true,
          roomOptions: {
            orderBy: { displayOrder: "asc" },
            include: {
              inventoryPool: true,
              ratePlans: { orderBy: { guestCount: "asc" } },
              roomUnits: { orderBy: { label: "asc" } },
            },
          },
          depositRules: { where: { active: true }, orderBy: { createdAt: "desc" } },
          addons: { where: { active: true }, orderBy: { createdAt: "asc" } },
          instructorAssignments: true,
        },
      })
    : null;
  if (
    (input.copyFromDateId && !sourceDate) ||
    (sourceDate && parseRetreatType(sourceDate.retreatType) !== input.retreatType) ||
    (sourceDate && sourceDate.eventKind !== eventKind) ||
    (sourceDate && venueProfile && sourceDate.venueProfileId !== venueProfile.id)
  ) {
    throw new Error("RETREAT_TYPE_MISMATCH");
  }

  const externalDateId = buildRetreatDateExternalId(input);
  const isOnline = capabilities.usesLiveRoom;
  const sourceDepositRule = sourceDate?.depositRules[0] || null;
  const requiresFullPayment =
    capabilities.paymentPolicy === "full_payment" ||
    input.paymentPolicy === "full_payment" ||
    sourceDepositRule?.depositType === RetreatDepositType.full_payment;
  const sourcePrices =
    sourceDate?.roomOptions.flatMap((option) =>
      option.ratePlans.filter((rate) => rate.active).map((rate) => rate.totalPricePence)
    ) || [];
  const standardPricePence = sourcePrices.length > 0 ? Math.min(...sourcePrices) : input.pricePence;
  const depositPercentageBasisPoints =
    !requiresFullPayment && sourceDepositRule?.depositType === RetreatDepositType.percentage
      ? sourceDepositRule.depositPercentageBasisPoints
      : !requiresFullPayment
        ? 2000
        : null;
  const fixedDepositAmountPence =
    !requiresFullPayment && sourceDepositRule?.depositType === RetreatDepositType.fixed_amount
      ? sourceDepositRule.fixedDepositAmountPence
      : null;
  const depositAmountPence = requiresFullPayment
    ? standardPricePence
    : fixedDepositAmountPence !== null
      ? Math.min(fixedDepositAmountPence, standardPricePence)
      : Math.round((standardPricePence * (depositPercentageBasisPoints || 2000)) / 10000);
  const balanceDueDaysBeforeStart = requiresFullPayment
    ? null
    : (sourceDepositRule?.balanceDueDaysBeforeStart ?? 56);
  const balanceDueAt =
    requiresFullPayment || balanceDueDaysBeforeStart === null
      ? null
      : new Date(input.startsAt.getTime() - balanceDueDaysBeforeStart * 86400000);
  const targetCapacity = input.capacity;

  const persist = async (tx: Prisma.TransactionClient) => {
    const retreatDate = await tx.retreatDate.create({
      data: {
        externalDateId,
        retreatSlug: input.retreatSlug,
        retreatTitleSnapshot: input.title,
        retreatLocationSnapshot: input.location,
        retreatType: input.retreatType,
        eventKind,
        experienceId: experience?.id || null,
        formatPresetId,
        timezone: format?.operationalDefaults.timezone || "Europe/London",
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        capacity: targetCapacity,
        status: RetreatDateStatus.draft,
        currency: sourceDate?.currency || "GBP",
        pricePence: standardPricePence,
        depositAmountPence,
        balanceDueAt,
        isRecorded:
          isOnline && (sourceDate?.isRecorded ?? format?.operationalDefaults.isRecorded ?? true),
        replayAccessDurationDays: isOnline
          ? (sourceDate?.replayAccessDurationDays ??
            format?.operationalDefaults.replayAccessDurationDays ??
            7)
          : null,
        chatEnabled: sourceDate?.chatEnabled ?? format?.operationalDefaults.chatEnabled ?? true,
        participantMicDefaultMuted: sourceDate?.participantMicDefaultMuted ?? isOnline,
        participantCameraDefaultOff: sourceDate?.participantCameraDefaultOff ?? isOnline,
        payInFullDiscountEnabled: false,
        payInFullDiscountPercent: sourceDate?.payInFullDiscountPercent ?? 5,
        payInFullDiscountCapPence: sourceDate?.payInFullDiscountCapPence ?? 5000,
        refundRuleId: sourceDate?.refundRuleId || null,
        venueProfileId: venueProfile?.id || null,
        paymentPlanSnapshotJson: {
          depositType: requiresFullPayment ? "full_payment" : "percentage",
          depositPercentageBasisPoints,
          fixedDepositAmountPence,
          balanceDueDaysBeforeStart,
        },
      },
    });

    if (venueProfile && capabilities.requiresAccommodation && !sourceDate) {
      for (const [groupIndex, group] of venueProfile.roomGroups.entries()) {
        const pool = await tx.retreatInventoryPool.create({
          data: {
            retreatDateId: retreatDate.id,
            inventoryType: RetreatInventoryType.bed_space,
            name: group.name,
            totalQuantity: group.quantity * group.capacityPerRoom,
          },
        });
        let sharedOptionId: string | null = null;
        if (group.allowShared) {
          const shared = await tx.retreatRoomOption.create({
            data: {
              retreatDateId: retreatDate.id,
              inventoryPoolId: pool.id,
              externalRoomOptionId: `venue-${group.id}-shared`,
              venueRoomGroupId: group.id,
              label: `${group.name} — Shared place`,
              description: group.description,
              roomType: "shared_twin",
              bookingUnit: RetreatBookingUnit.bed_space,
              inventoryUnitsPerBooking: 1,
              guestsIncluded: 1,
              guestCountPerUnit: 1,
              allowedGuestCountsJson: [1],
              capacity: pool.totalQuantity,
              availableSpots: pool.totalQuantity,
              pricePence: input.pricePence,
              pricePerPersonPence: input.pricePence,
              displayOrder: groupIndex * 2,
            },
          });
          sharedOptionId = shared.id;
          await tx.retreatRatePlan.create({
            data: {
              roomOptionId: shared.id,
              guestCount: 1,
              totalPricePence: input.pricePence,
              earlyBirdPricePence: input.earlyBirdPricePence ?? null,
              earlyBirdEndsAt: input.earlyBirdPricePence ? input.earlyBirdEndsAt : null,
              currency: "GBP",
            },
          });
        }

        const privateGuestCounts = readPrivateGuestCounts(group.privateGuestCountsJson);
        let privateOptionId: string | null = null;
        if (privateGuestCounts.length > 0) {
          const privatePrices = privateGuestCounts.map((count) => input.pricePence * count);
          const privateRoom = await tx.retreatRoomOption.create({
            data: {
              retreatDateId: retreatDate.id,
              inventoryPoolId: pool.id,
              externalRoomOptionId: `venue-${group.id}-private`,
              venueRoomGroupId: group.id,
              label: `${group.name} — Private room`,
              description: group.description,
              roomType: "private",
              bookingUnit: RetreatBookingUnit.whole_room,
              inventoryUnitsPerBooking: group.capacityPerRoom,
              guestsIncluded: privateGuestCounts[0],
              allowedGuestCountsJson: privateGuestCounts,
              capacity: group.quantity,
              availableSpots: group.quantity,
              pricePence: Math.min(...privatePrices),
              roomCount: group.quantity,
              displayOrder: groupIndex * 2 + 1,
            },
          });
          privateOptionId = privateRoom.id;
          for (const [rateIndex, guestCount] of privateGuestCounts.entries()) {
            await tx.retreatRatePlan.create({
              data: {
                roomOptionId: privateRoom.id,
                guestCount,
                totalPricePence: privatePrices[rateIndex],
                earlyBirdPricePence:
                  input.earlyBirdPricePence === null || input.earlyBirdPricePence === undefined
                    ? null
                    : input.earlyBirdPricePence * guestCount,
                earlyBirdEndsAt: input.earlyBirdPricePence ? input.earlyBirdEndsAt : null,
                currency: "GBP",
              },
            });
          }
        }

        const roomOptionId = privateOptionId || sharedOptionId;
        if (!roomOptionId) throw new Error("RETREAT_VENUE_ROOMS_REQUIRED");
        for (const room of group.roomTemplates) {
          await tx.retreatRoomUnit.create({
            data: {
              retreatDateId: retreatDate.id,
              roomOptionId,
              inventoryPoolId: pool.id,
              label: room.label,
              capacityUnits: group.capacityPerRoom,
            },
          });
        }
      }

      await tx.retreatDepositRule.create({
        data: {
          retreatDateId: retreatDate.id,
          depositType: requiresFullPayment
            ? RetreatDepositType.full_payment
            : RetreatDepositType.percentage,
          depositPercentageBasisPoints,
          fixedDepositAmountPence: null,
          balanceDueAt,
          balanceDueDaysBeforeStart,
          active: true,
        },
      });
      return retreatDate;
    }

    if (sourceDate) {
      const inventoryPoolIds = new Map<string, string>();
      for (const pool of sourceDate.inventoryPools) {
        const createdPool = await tx.retreatInventoryPool.create({
          data: {
            retreatDateId: retreatDate.id,
            inventoryType: pool.inventoryType,
            name: pool.name,
            totalQuantity:
              isOnline && pool.inventoryType === RetreatInventoryType.online_live_place
                ? input.capacity
                : pool.totalQuantity,
            active: pool.active,
          },
        });
        inventoryPoolIds.set(pool.id, createdPool.id);
      }

      const roomOptionIds = new Map<string, string>();
      for (const option of sourceDate.roomOptions) {
        const optionCapacity = isOnline ? input.capacity : option.capacity;
        const createdOption = await tx.retreatRoomOption.create({
          data: {
            retreatDateId: retreatDate.id,
            inventoryPoolId: option.inventoryPoolId
              ? inventoryPoolIds.get(option.inventoryPoolId) || null
              : null,
            externalRoomOptionId: option.externalRoomOptionId,
            venueRoomGroupId: option.venueRoomGroupId,
            label: option.label,
            description: option.description,
            roomType: option.roomType,
            bookingUnit: option.bookingUnit,
            inventoryUnitsPerBooking: option.inventoryUnitsPerBooking,
            guestsIncluded: option.guestsIncluded,
            guestCountPerUnit: option.guestCountPerUnit,
            physicalRoomCount: option.physicalRoomCount,
            bedsPerPhysicalRoom: option.bedsPerPhysicalRoom,
            allowedGuestCountsJson: isOnline ? [1] : (option.allowedGuestCountsJson ?? undefined),
            capacity: optionCapacity,
            availableSpots: optionCapacity,
            pricePence: option.pricePence,
            pricePerPersonPence: option.pricePerPersonPence,
            roomCount: option.roomCount,
            depositAmountPence: requiresFullPayment ? option.pricePence : option.depositAmountPence,
            isWaitlistOnly: false,
            displayOrder: option.displayOrder,
            active: option.active,
          },
        });
        roomOptionIds.set(option.id, createdOption.id);

        for (const ratePlan of option.ratePlans) {
          if (isOnline && ratePlan.guestCount === 2) continue;
          const sourceEarlyBirdSaving =
            ratePlan.earlyBirdPricePence === null
              ? null
              : Math.max(ratePlan.totalPricePence - ratePlan.earlyBirdPricePence, 0);
          const earlyBirdPricePence = input.earlyBirdEndsAt
            ? option.ratePlans.length === 1 && sourceDate.roomOptions.length === 1
              ? (input.earlyBirdPricePence ?? null)
              : sourceEarlyBirdSaving && sourceEarlyBirdSaving > 0
                ? Math.max(ratePlan.totalPricePence - sourceEarlyBirdSaving, 0)
                : null
            : null;
          await tx.retreatRatePlan.create({
            data: {
              roomOptionId: createdOption.id,
              guestCount: ratePlan.guestCount,
              totalPricePence: ratePlan.totalPricePence,
              earlyBirdPricePence,
              earlyBirdEndsAt: earlyBirdPricePence === null ? null : input.earlyBirdEndsAt,
              currency: ratePlan.currency,
              active: ratePlan.active,
            },
          });
        }

        for (const unit of option.roomUnits) {
          await tx.retreatRoomUnit.create({
            data: {
              retreatDateId: retreatDate.id,
              roomOptionId: createdOption.id,
              inventoryPoolId: option.inventoryPoolId
                ? inventoryPoolIds.get(option.inventoryPoolId) || null
                : null,
              label: unit.label,
              capacityUnits: unit.capacityUnits,
              status: "available",
              notes: unit.notes,
            },
          });
        }
      }

      for (const addon of sourceDate.addons) {
        await tx.retreatAddon.create({
          data: {
            retreatDateId: retreatDate.id,
            inventoryPoolId: addon.inventoryPoolId
              ? inventoryPoolIds.get(addon.inventoryPoolId) || null
              : null,
            name: addon.name,
            description: addon.description,
            pricePence: addon.pricePence,
            currency: addon.currency,
            requiresTimeSlot: addon.requiresTimeSlot,
            active: addon.active,
          },
        });
      }

      for (const assignment of sourceDate.instructorAssignments) {
        await tx.retreatDateInstructorAssignment.create({
          data: { retreatDateId: retreatDate.id, userId: assignment.userId },
        });
      }

      await tx.retreatDepositRule.create({
        data: {
          retreatDateId: retreatDate.id,
          depositType: requiresFullPayment
            ? RetreatDepositType.full_payment
            : sourceDepositRule?.depositType || RetreatDepositType.percentage,
          depositPercentageBasisPoints,
          fixedDepositAmountPence,
          balanceDueAt,
          balanceDueDaysBeforeStart,
          active: true,
        },
      });
      return retreatDate;
    }

    const inventoryType = isOnline
      ? RetreatInventoryType.online_live_place
      : RetreatInventoryType.ticket;
    const bookingUnit = isOnline ? RetreatBookingUnit.online_live_place : RetreatBookingUnit.ticket;
    const optionLabel = isOnline ? "Live workshop ticket" : "Event ticket";
    const optionId = isOnline ? "live-workshop-ticket" : "event-ticket";

    const inventoryPool = await tx.retreatInventoryPool.create({
      data: {
        retreatDateId: retreatDate.id,
        inventoryType,
        name: optionLabel,
        totalQuantity: input.capacity,
        active: true,
      },
    });

    const roomOption = await tx.retreatRoomOption.create({
      data: {
        retreatDateId: retreatDate.id,
        inventoryPoolId: inventoryPool.id,
        externalRoomOptionId: optionId,
        label: optionLabel,
        description: isOnline
          ? "Live online workshop access."
          : "Admission for selected number of people.",
        roomType: isOnline ? "virtual" : "ticket",
        bookingUnit,
        inventoryUnitsPerBooking: 1,
        guestsIncluded: 1,
        guestCountPerUnit: 1,
        capacity: input.capacity,
        availableSpots: input.capacity,
        pricePence: input.pricePence,
        depositAmountPence,
        displayOrder: 1,
        active: true,
      },
    });

    await tx.retreatRatePlan.create({
      data: {
        roomOptionId: roomOption.id,
        guestCount: 1,
        totalPricePence: input.pricePence,
        earlyBirdPricePence: input.earlyBirdPricePence ?? null,
        earlyBirdEndsAt: input.earlyBirdPricePence ? input.earlyBirdEndsAt : null,
        currency: "GBP",
        active: true,
      },
    });

    await tx.retreatDepositRule.create({
      data: {
        retreatDateId: retreatDate.id,
        depositType: requiresFullPayment
          ? RetreatDepositType.full_payment
          : RetreatDepositType.percentage,
        depositPercentageBasisPoints,
        fixedDepositAmountPence: null,
        balanceDueAt,
        balanceDueDaysBeforeStart,
        active: true,
      },
    });

    return retreatDate;
  };
  return transaction ? persist(transaction) : db.$transaction(persist);
}

export type RetreatPublishValidation = {
  valid: boolean;
  errors: string[];
};

async function validateRetreatDateForPublishing(
  retreatDateId: string
): Promise<RetreatPublishValidation> {
  const retreatDate = await db.retreatDate.findUnique({
    where: { id: retreatDateId },
    include: {
      inventoryPools: { where: { active: true } },
      roomOptions: {
        where: { active: true },
        include: {
          ratePlans: { where: { active: true } },
          roomUnits: true,
        },
      },
      depositRules: { where: { active: true } },
    },
  });
  if (!retreatDate) throw new Error("NOT_FOUND");

  const errors: string[] = [];
  const now = new Date();
  if (retreatDate.startsAt <= now || retreatDate.endsAt <= retreatDate.startsAt) {
    errors.push("Dates must describe a future experience.");
  }
  if (retreatDate.bookingOpensAt && retreatDate.bookingOpensAt >= retreatDate.startsAt) {
    errors.push("Booking must open before the experience starts.");
  }
  if (retreatDate.bookingClosesAt && retreatDate.bookingClosesAt > retreatDate.startsAt) {
    errors.push("Booking must close no later than the experience start.");
  }
  if (retreatDate.capacity < 1) errors.push("Capacity must be at least one place.");
  const capabilities = getRetreatEventCapabilities(retreatDate.eventKind);
  if (!retreatDate.accommodationConfiguredAt) {
    errors.push(
      capabilities.requiresAccommodation
        ? "Save accommodation choices and prices before opening bookings."
        : "Save ticket prices before opening bookings."
    );
  }

  const appTemplate = retreatDate.experienceId
    ? await getPublishedRetreatExperienceTemplateById(retreatDate.experienceId)
    : null;
  const templates = retreatDate.experienceId ? [] : await getRetreatTemplates();
  if (!appTemplate && !templates.some((template) => template.slug === retreatDate.retreatSlug)) {
    errors.push("Publish the event page before opening bookings.");
  }
  if (retreatDate.inventoryPools.length === 0) {
    errors.push("At least one active inventory pool is required.");
  }
  if (retreatDate.roomOptions.length === 0) {
    errors.push(
      capabilities.admission === "ticket"
        ? "At least one active ticket is required."
        : "At least one active accommodation option is required."
    );
  }
  if (retreatDate.depositRules.length !== 1) {
    errors.push("Exactly one active payment rule is required.");
  }

  for (const option of retreatDate.roomOptions) {
    if (option.capacity < 1) errors.push(`${option.label} must have available inventory.`);
    if (option.ratePlans.length === 0) {
      errors.push(`${option.label} needs at least one active price.`);
    }
    for (const rate of option.ratePlans) {
      if (rate.totalPricePence < 0) errors.push(`${option.label} has an invalid price.`);
      if (
        (rate.earlyBirdPricePence === null) !== (rate.earlyBirdEndsAt === null) ||
        (rate.earlyBirdPricePence !== null &&
          (rate.earlyBirdPricePence >= rate.totalPricePence ||
            rate.earlyBirdPricePence < 0 ||
            rate.earlyBirdEndsAt! >= retreatDate.startsAt))
      ) {
        errors.push(`${option.label} has an invalid early-bird offer.`);
      }
    }

    if (capabilities.requiresAccommodation) {
      const physicalCapacity = retreatDate.roomOptions
        .flatMap((candidate) => candidate.roomUnits)
        .filter((unit) =>
          option.inventoryPoolId
            ? unit.inventoryPoolId === option.inventoryPoolId
            : unit.roomOptionId === option.id
        )
        .reduce((sum, unit) => sum + unit.capacityUnits, 0);
      const requiredCapacity = option.capacity * Math.max(option.inventoryUnitsPerBooking, 1);
      if (physicalCapacity < requiredCapacity) {
        errors.push(
          `${option.label} can consume ${requiredCapacity} base units but only ${physicalCapacity} physical room spaces are configured.`
        );
      }
    }
  }

  const rule = retreatDate.depositRules[0];
  if (capabilities.paymentPolicy === "full_payment" && rule?.depositType !== "full_payment") {
    errors.push("This event format must use full payment.");
  }

  return { valid: errors.length === 0, errors };
}

export async function updateAdminRetreatTicketPrices(
  retreatDateId: string,
  rates: Array<{ id: string; pricePence: number }>,
  pairPrices?: Record<string, number | null>
) {
  await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-configuration:${retreatDateId}`);
    const date = await tx.retreatDate.findUnique({
      where: { id: retreatDateId },
      include: { roomOptions: { include: { ratePlans: true } } },
    });
    if (!date) throw new Error("NOT_FOUND");
    if (
      date.status !== "draft" ||
      getRetreatEventCapabilities(date.eventKind, date.retreatType).admission !== "ticket"
    )
      throw new Error("RETREAT_PRICING_LOCKED");
    const existing = date.roomOptions
      .flatMap((option) => option.ratePlans)
      .filter((rate) => !pairPrices || rate.guestCount === 1);
    if (date.roomOptions.some((option) => !option.ratePlans.length))
      throw new Error("INVALID_PRICE");
    if (
      !rates.length ||
      rates.length !== existing.length ||
      new Set(rates.map((rate) => rate.id)).size !== rates.length ||
      rates.some(
        (rate) =>
          !existing.some((item) => item.id === rate.id) ||
          !Number.isSafeInteger(rate.pricePence) ||
          rate.pricePence < 0
      )
    )
      throw new Error("INVALID_PRICE");
    for (const rate of rates) {
      const old = existing.find((item) => item.id === rate.id)!;
      await tx.retreatRatePlan.update({
        where: { id: rate.id },
        data: {
          totalPricePence: rate.pricePence,
          ...(old.earlyBirdPricePence !== null && old.earlyBirdPricePence >= rate.pricePence
            ? { earlyBirdPricePence: null, earlyBirdEndsAt: null }
            : {}),
        },
      });
    }
    if (pairPrices) {
      if (date.eventKind !== "online_workshop") throw new Error("INVALID_PRICE");
      for (const [roomOptionId, amount] of Object.entries(pairPrices)) {
        const option = date.roomOptions.find((item) => item.id === roomOptionId);
        if (!option || (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0)))
          throw new Error("INVALID_PRICE");
        if (amount === null) {
          await tx.retreatRatePlan.updateMany({
            where: { roomOptionId, guestCount: 2 },
            data: { active: false },
          });
        } else {
          await tx.retreatRatePlan.upsert({
            where: { roomOptionId_guestCount: { roomOptionId, guestCount: 2 } },
            create: {
              roomOptionId,
              guestCount: 2,
              totalPricePence: amount,
              currency: date.currency,
            },
            update: {
              active: true,
              totalPricePence: amount,
              earlyBirdPricePence: null,
              earlyBirdEndsAt: null,
            },
          });
        }
        await tx.retreatRoomOption.update({
          where: { id: roomOptionId },
          data: { allowedGuestCountsJson: amount === null ? [1] : [1, 2] },
        });
      }
    }
    const minimum = Math.min(...rates.map((rate) => rate.pricePence));
    for (const option of date.roomOptions)
      await tx.retreatRoomOption.update({
        where: { id: option.id },
        data: {
          pricePence: Math.min(
            ...rates
              .filter((rate) => option.ratePlans.some((item) => item.id === rate.id))
              .map((rate) => rate.pricePence)
          ),
        },
      });
    await tx.retreatDate.update({
      where: { id: date.id },
      data: {
        pricePence: minimum,
        depositAmountPence: minimum,
        accommodationConfiguredAt: new Date(),
      },
    });
  });
  return { saved: true };
}

export async function publishAdminRetreatDate(retreatDateId: string) {
  const validation = await validateRetreatDateForPublishing(retreatDateId);
  if (!validation.valid) {
    const error = new Error("RETREAT_PUBLISH_VALIDATION_FAILED");
    Object.assign(error, { validationErrors: validation.errors });
    throw error;
  }

  const result = await db.retreatDate.updateMany({
    where: { id: retreatDateId, status: RetreatDateStatus.draft },
    data: { status: RetreatDateStatus.open },
  });
  if (result.count === 0) throw new Error("INVALID_STATUS_TRANSITION");
  return getAdminRetreatDetail(retreatDateId);
}

export async function updateAdminRetreatSalesStatus(
  retreatDateId: string,
  requestedStatus: "open" | "closed" | "completed"
) {
  const current = await db.retreatDate.findUnique({
    where: { id: retreatDateId },
    select: { status: true, endsAt: true },
  });
  if (!current) throw new Error("NOT_FOUND");

  if (requestedStatus === "open") {
    if (current.status === RetreatDateStatus.draft) {
      return publishAdminRetreatDate(retreatDateId);
    }
    if (current.status !== RetreatDateStatus.closed) throw new Error("INVALID_STATUS_TRANSITION");
  } else if (requestedStatus === "closed") {
    if (
      current.status !== RetreatDateStatus.open &&
      current.status !== RetreatDateStatus.sold_out
    ) {
      throw new Error("INVALID_STATUS_TRANSITION");
    }
  } else if (
    current.endsAt > new Date() ||
    !(
      [
        RetreatDateStatus.open,
        RetreatDateStatus.closed,
        RetreatDateStatus.sold_out,
      ] as RetreatDateStatus[]
    ).includes(current.status)
  ) {
    throw new Error("INVALID_STATUS_TRANSITION");
  }

  await db.retreatDate.update({
    where: { id: retreatDateId },
    data: { status: requestedStatus },
  });
  return getAdminRetreatDetail(retreatDateId);
}

export async function sendRetreatBalanceDueEmails(input: {
  retreatDateId: string;
  mode?: "due" | "chaser";
  actorUserId?: string | null;
  preview?: boolean;
}) {
  const retreatDate = await db.retreatDate.findUnique({
    where: { id: input.retreatDateId },
    include: {
      bookings: {
        where: {
          bookingStatus: { in: ["balance_due", "deposit_paid", "paid_in_full"] },
          paymentStatus: { in: ["deposit_paid", "partially_paid", "paid_in_full"] },
        },
        include: {
          instalments: { orderBy: { sequence: "asc" } },
        },
      },
    },
  });
  if (!retreatDate) throw new Error("NOT_FOUND");

  const recipients: Array<{ bookingId: string; name: string; email: string; amountPence: number }> =
    [];
  let sent = 0;
  let skippedPaidInFull = 0;
  let skippedNoPaymentDue = 0;
  let skippedNoPaymentLink = 0;
  for (const booking of retreatDate.bookings) {
    if (
      booking.paymentStatus === "paid_in_full" ||
      booking.bookingStatus === "paid_in_full" ||
      booking.balanceAmountPence <= 0
    ) {
      skippedPaidInFull += 1;
      continue;
    }

    const nextInstalment =
      booking.instalments.find((instalment) => instalment.status === "pending") || null;
    if (!nextInstalment && booking.balanceAmountPence <= 0) {
      skippedNoPaymentDue += 1;
      continue;
    }

    if (!booking.balancePaymentUrlToken) {
      skippedNoPaymentLink += 1;
      continue;
    }
    recipients.push({
      bookingId: booking.id,
      name: `${booking.purchaserFirstName} ${booking.purchaserLastName}`,
      email: booking.purchaserEmail,
      amountPence: nextInstalment?.amountPence || booking.balanceAmountPence,
    });
    if (input.preview) continue;
    const paymentUrl = buildAbsoluteUrl(`/retreats/balance/${booking.balancePaymentUrlToken}`);
    const due = balanceDate(retreatDate, booking.balanceDueAt, nextInstalment?.dueAt);
    await sendPostmarkReactEmail({
      to: booking.purchaserEmail,
      subject:
        input.mode === "chaser"
          ? `${retreatDate.retreatTitleSnapshot}: balance reminder`
          : `${retreatDate.retreatTitleSnapshot}: balance payment`,
      react: RetreatBalanceDueEmail({
        firstName: booking.purchaserFirstName,
        retreatName: retreatDate.retreatTitleSnapshot,
        retreatDates: formatDateRange(retreatDate.startsAt, retreatDate.endsAt),
        balanceAmount: formatCurrency(
          nextInstalment?.amountPence || booking.balanceAmountPence,
          booking.currency
        ),
        dueDate: due ? formatDate(due) : "Before arrival",
        paymentUrl,
      }),
      textBody: `${retreatDate.retreatTitleSnapshot} balance payment\nAmount due: ${formatCurrency(nextInstalment?.amountPence || booking.balanceAmountPence, booking.currency)}${due ? `\nDue by: ${formatDate(due)}` : ""}\nPay here: ${paymentUrl}`,
      tag: input.mode === "chaser" ? "retreat-balance-chaser" : "retreat-balance-due",
      templateKey: input.mode === "chaser" ? "retreat-balance-chaser" : "retreat-balance-due",
      metadata: {
        bookingId: booking.id,
        retreatSlug: retreatDate.retreatSlug,
      },
      dispatchMode: "immediate_best_effort",
    });
    if (nextInstalment) {
      await db.retreatBookingInstalment.update({
        where: { id: nextInstalment.id },
        data: {
          lastReminderSentAt: new Date(),
          lastReminderMode: input.mode === "chaser" ? "chaser" : "due",
          lastReminderSentByUserId: input.actorUserId || null,
        },
      });
    }
    sent += 1;
  }

  return {
    sent,
    recipients,
    skipped: skippedPaidInFull + skippedNoPaymentDue + skippedNoPaymentLink,
    skippedPaidInFull,
    skippedNoPaymentDue,
    skippedNoPaymentLink,
  };
}

export async function setUpRetreatOnlineRoom(retreatDateId: string) {
  const retreatDate = await db.retreatDate.findUnique({
    where: { id: retreatDateId },
  });
  if (!retreatDate) throw new Error("NOT_FOUND");
  if (retreatDate.retreatType !== "online") throw new Error("NOT_ONLINE_RETREAT");

  if (
    retreatDate.dailyRoomName &&
    retreatDate.dailyRoomUrl &&
    retreatDate.onlineRoomSetupStatus === ClassRoomSetupStatus.ready
  ) {
    return retreatDate;
  }

  if (!isDailyConfigured()) {
    await db.retreatDate.update({
      where: { id: retreatDate.id },
      data: {
        onlineRoomSetupStatus: ClassRoomSetupStatus.pending,
        onlineRoomSetupError: "Daily is not configured",
      },
    });
    throw new Error("DAILY_NOT_CONFIGURED");
  }

  try {
    const room = await createSessionRoom(
      `retreat-${retreatDate.id}`,
      retreatDate.startsAt,
      retreatDate.endsAt,
      {
        maxParticipants: retreatDate.capacity + 4,
        expiresAt: retreatRoomExpiresAt(retreatDate.endsAt),
      }
    );
    const updated = await db.retreatDate.update({
      where: { id: retreatDate.id },
      data: {
        dailyRoomName: room.roomName,
        dailyRoomUrl: room.roomUrl,
        onlineRoomSetupStatus: ClassRoomSetupStatus.ready,
        onlineRoomSetupError: null,
        liveRoomState:
          retreatDate.liveRoomState === RetreatLiveRoomState.unprepared
            ? RetreatLiveRoomState.prepared
            : retreatDate.liveRoomState,
      },
    });
    if (updated.isRecorded) {
      const existingReplay = await db.replayAsset.findFirst({
        where: { retreatDateId: updated.id, resourceType: "retreat_date" },
        orderBy: { createdAt: "asc" },
      });
      if (existingReplay) {
        await db.replayAsset.update({
          where: { id: existingReplay.id },
          data: { dailyRoomName: room.roomName },
        });
      } else {
        await db.replayAsset.create({
          data: {
            resourceType: "retreat_date",
            retreatDateId: updated.id,
            dailyRoomName: room.roomName,
            recordingConfigSnapshotJson: {
              replayAccessDurationDays: updated.replayAccessDurationDays,
            },
          },
        });
      }
    }
    return updated;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create Daily room";
    await db.retreatDate.update({
      where: { id: retreatDate.id },
      data: {
        onlineRoomSetupStatus: ClassRoomSetupStatus.failed,
        onlineRoomSetupError: message,
      },
    });
    throw error;
  }
}

async function getAddonReservedQuantity(addonId: string) {
  const now = new Date();
  const result = await db.retreatBookingItem.aggregate({
    where: {
      addonId,
      itemType: RetreatBookingItemType.addon,
      booking: {
        OR: [
          { bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES } },
          {
            bookingStatus: RetreatBookingStatus.pending,
            createdAt: { gt: new Date(now.getTime() - RETREAT_PAYMENT_WINDOW_MS) },
          },
        ],
      },
    },
    _sum: { quantity: true },
  });
  return result._sum.quantity || 0;
}

export async function getAdminRetreatDetail(retreatDateId: string) {
  const bookingRows = await db.retreatDate.findUnique({
    where: { id: retreatDateId },
    include: {
      venueProfile: true,
      inventoryPools: { orderBy: { createdAt: "asc" } },
      bookings: {
        orderBy: { createdAt: "asc" },
        include: {
          roomOption: true,
          roomUnit: true,
          instalments: {
            orderBy: { sequence: "asc" },
          },
          cancellationRequests: {
            orderBy: { requestedAt: "desc" },
          },
          onlineAccessEntitlements: true,
          items: {
            where: { itemType: RetreatBookingItemType.addon },
            include: { addon: true },
          },
        },
      },
      roomOptions: {
        orderBy: { displayOrder: "asc" },
        include: {
          ratePlans: { orderBy: { guestCount: "asc" } },
          roomUnits: {
            orderBy: { label: "asc" },
            include: {
              bookings: {
                where: { bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES } },
                select: {
                  id: true,
                  roomOption: { select: { inventoryUnitsPerBooking: true } },
                  items: {
                    where: {
                      itemType: {
                        in: [
                          RetreatBookingItemType.accommodation,
                          RetreatBookingItemType.online_live_place,
                        ],
                      },
                    },
                    select: { quantity: true },
                  },
                },
              },
            },
          },
        },
      },
      depositRules: {
        where: { active: true },
        orderBy: { createdAt: "desc" },
      },
      addons: {
        orderBy: { createdAt: "asc" },
        include: { inventoryPool: true },
      },
      giftPurchases: {
        where: { type: "retreat" },
        include: {
          retreatRoomOption: true,
          cancellationRequests: { orderBy: { requestedAt: "desc" }, take: 1 },
        },
        orderBy: { createdAt: "asc" },
      },
      replayAssets: {
        where: { resourceType: "retreat_date" },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  if (!bookingRows) throw new Error("NOT_FOUND");

  const [registrationRows, templates, venues, publishReadiness] = await Promise.all([
    getAdminRegistrationRows(retreatDateId),
    getRetreatTemplates(),
    getRetreatVenues(),
    bookingRows.status === "draft"
      ? validateRetreatDateForPublishing(retreatDateId)
      : Promise.resolve(null),
  ]);
  const contentTemplate = templates.find((template) => template.slug === bookingRows.retreatSlug);
  const contentVenue =
    venues.find((venue) => venue.id === bookingRows.venueProfile?.contentfulVenueId) ||
    (contentTemplate ? getTemplateVenue(contentTemplate, venues) : null);
  const contentfulLink = (entryId?: string) =>
    entryId && process.env.CONTENTFUL_SPACE_ID
      ? `https://app.contentful.com/spaces/${process.env.CONTENTFUL_SPACE_ID}/environments/${process.env.CONTENTFUL_ENVIRONMENT || "master"}/entries/${entryId}`
      : null;

  const revenuePence =
    bookingRows.bookings.reduce(
      (sum, booking) => sum + booking.depositPaidPence + booking.balancePaidPence,
      0
    ) +
    bookingRows.giftPurchases
      .filter((gift) => gift.status === GiftPurchaseStatus.purchased)
      .reduce((sum, gift) => sum + gift.totalPaidPence - gift.refundedAmountPence, 0);
  const activeDepositRule = bookingRows.depositRules[0];
  const addons = await Promise.all(
    bookingRows.addons.map(async (addon) => {
      const reserved = await getAddonReservedQuantity(addon.id);
      return {
        id: addon.id,
        name: addon.name,
        description: addon.description,
        pricePence: addon.pricePence,
        currency: addon.currency,
        totalQuantity: addon.inventoryPool?.totalQuantity ?? null,
        availableQuantity: addon.inventoryPool
          ? Math.max(addon.inventoryPool.totalQuantity - reserved, 0)
          : null,
        requiresTimeSlot: addon.requiresTimeSlot,
        active: addon.active,
      };
    })
  );
  const workshopSetupByBooking = new Map(
    bookingRows.retreatType === "online"
      ? await Promise.all(
          bookingRows.bookings.map(async (booking) => {
            if (!booking.attendeeUserId) return [booking.id, null] as const;
            const setup = await getWorkshopSetupState(booking.attendeeUserId);
            return [booking.id, setup] as const;
          })
        )
      : []
  );

  return {
    id: bookingRows.id,
    publicDateId: bookingRows.externalDateId,
    contentLinks: {
      experience: bookingRows.experienceId
        ? `/admin/retreats/experiences/${bookingRows.experienceId}`
        : contentfulLink(contentTemplate?.id),
      venue: contentfulLink(contentVenue?.id),
    },
    publishReadiness,
    retreatSlug: bookingRows.retreatSlug,
    title: bookingRows.retreatTitleSnapshot,
    location: bookingRows.retreatLocationSnapshot,
    timezone: bookingRows.timezone,
    startDate: bookingRows.startsAt.toISOString(),
    endDate: bookingRows.endsAt.toISOString(),
    status: bookingRows.status,
    retreatType: bookingRows.retreatType,
    eventKind: bookingRows.eventKind,
    liveRoomPrepared: bookingRows.onlineRoomSetupStatus === ClassRoomSetupStatus.ready,
    liveRoomState: bookingRows.liveRoomState,
    liveDisplayMode: bookingRows.liveDisplayMode,
    liveDisplayVersion: bookingRows.liveDisplayVersion,
    focusedPresenterUserId: bookingRows.focusedPresenterUserId,
    replayPublished: bookingRows.replayAvailable,
    replayAssets: bookingRows.replayAssets.map((asset) => ({
      id: asset.id,
      status: asset.status,
      completedAt: asset.completedAt?.toISOString() || null,
      deleteAfterAt: asset.deleteAfterAt?.toISOString() || null,
    })),
    roomSetupStatus: bookingRows.onlineRoomSetupStatus,
    roomSetupError: bookingRows.onlineRoomSetupError,
    capacity: bookingRows.capacity,
    revenuePence,
    depositAmountPence: bookingRows.depositAmountPence,
    pricePence: bookingRows.pricePence,
    singleRoomSupplementPence: bookingRows.singleRoomSupplementPence,
    balanceDueAt:
      (
        (activeDepositRule?.depositType === RetreatDepositType.percentage
          ? stirlingTerms(bookingRows)
          : undefined
        )?.balanceDueAt ?? bookingRows.balanceDueAt
      )?.toISOString() || null,
    paymentPolicy:
      activeDepositRule?.depositType === RetreatDepositType.full_payment
        ? ("full_payment" as const)
        : ("deposit" as const),
    depositRule: activeDepositRule
      ? {
          depositType: activeDepositRule.depositType,
          depositPercentageBasisPoints: activeDepositRule.depositPercentageBasisPoints,
          fixedDepositAmountPence: activeDepositRule.fixedDepositAmountPence,
          balanceDueDaysBeforeStart: activeDepositRule.balanceDueDaysBeforeStart,
        }
      : null,
    pricingLocked: bookingRows.status !== RetreatDateStatus.draft,
    accommodationConfigured:
      !getRetreatEventCapabilities(bookingRows.eventKind).requiresAccommodation ||
      Boolean(bookingRows.accommodationConfiguredAt),
    inventoryPools: bookingRows.inventoryPools.map((pool) => ({
      id: pool.id,
      name: pool.name,
      inventoryType: pool.inventoryType,
      totalQuantity: pool.totalQuantity,
      active: pool.active,
    })),
    roomOptions: bookingRows.roomOptions.map((roomOption) => ({
      id: roomOption.id,
      label: roomOption.label,
      description: roomOption.description,
      roomType: roomOption.roomType,
      inventoryPoolId: roomOption.inventoryPoolId,
      inventoryUnitsPerBooking: roomOption.inventoryUnitsPerBooking,
      capacity: roomOption.capacity,
      bookingUnit: roomOption.bookingUnit,
      active: roomOption.active,
    })),
    ratePlans: bookingRows.roomOptions.flatMap((roomOption) =>
      roomOption.ratePlans.map((ratePlan) => ({
        id: ratePlan.id,
        roomOptionId: roomOption.id,
        roomLabel: roomOption.label,
        guestCount: ratePlan.guestCount,
        totalPricePence: ratePlan.totalPricePence,
        earlyBirdPricePence: ratePlan.earlyBirdPricePence,
        earlyBirdEndsAt: ratePlan.earlyBirdEndsAt?.toISOString() || null,
        active: ratePlan.active,
      }))
    ),
    addons,
    roomUnits: bookingRows.roomOptions.flatMap((roomOption) =>
      roomOption.roomUnits.map((unit) => ({
        id: unit.id,
        roomOptionId: roomOption.id,
        inventoryPoolId: unit.inventoryPoolId,
        roomOptionLabel: roomOption.label,
        label: unit.label,
        capacityUnits: unit.capacityUnits,
        occupiedUnits: unit.bookings.reduce(
          (sum, booking) =>
            sum +
            Math.max(
              booking.items.reduce((itemSum, item) => itemSum + item.quantity, 0) ||
                booking.roomOption?.inventoryUnitsPerBooking ||
                1,
              1
            ),
          0
        ),
        status: unit.status,
      }))
    ),
    gifts: bookingRows.giftPurchases.map((gift) => ({
      minimumRefundPence: stirlingGiftRefund(gift, bookingRows, new Date())?.refundableAmountPence,
      id: gift.id,
      purchaserName: `${gift.purchaserFirstName} ${gift.purchaserLastName}`.trim(),
      purchaserEmail: gift.purchaserEmail,
      recipientName: `${gift.recipientFirstName} ${gift.recipientLastName}`.trim(),
      recipientEmail: gift.recipientEmail,
      roomLabel: gift.retreatRoomOption?.label || null,
      guestCount: gift.retreatGuestCount || 1,
      totalPaidPence: gift.totalPaidPence,
      refundedAmountPence: gift.refundedAmountPence,
      status: gift.status,
      purchasedAt: gift.purchasedAt?.toISOString() || null,
      redeemedAt: gift.redeemedAt?.toISOString() || null,
      deliveryTarget: gift.deliveryTarget,
      deliveryEmailSentAt: gift.deliveryEmailSentAt?.toISOString() || null,
      liveReminder24hSentAt: gift.liveReminder24hSentAt?.toISOString() || null,
      liveReminder1hSentAt: gift.liveReminder1hSentAt?.toISOString() || null,
      cancellationRequest: gift.cancellationRequests[0]
        ? {
            manualReview: needsRefundReview(gift.cancellationRequests[0]),
            id: gift.cancellationRequests[0].id,
            status: gift.cancellationRequests[0].status,
            reason: gift.cancellationRequests[0].reason,
            refundableAmountPence: gift.cancellationRequests[0].refundableAmountPence,
            requestedAt: gift.cancellationRequests[0].requestedAt.toISOString(),
          }
        : null,
    })),
    bookings: bookingRows.bookings.map((booking) => ({
      id: booking.id,
      attendees: registrationRows.filter((attendee) => attendee.bookingId === booking.id),
      purchaserName: `${booking.purchaserFirstName} ${booking.purchaserLastName}`.trim(),
      purchaserEmail: booking.purchaserEmail,
      attendeeName: `${booking.attendeeFirstName} ${booking.attendeeLastName}`.trim(),
      attendeeEmail: booking.attendeeEmail,
      accountLinked: Boolean(booking.attendeeUserId),
      setupComplete: workshopSetupByBooking.get(booking.id)?.complete || false,
      setupMissing: workshopSetupByBooking.get(booking.id)?.missing || [],
      liveAccessEnabled: booking.onlineAccessEntitlements.some(
        (entitlement) => entitlement.liveAccessEnabled
      ),
      liveReminder24hSentAt: booking.liveReminder24hSentAt?.toISOString() || null,
      liveReminder1hSentAt: booking.liveReminder1hSentAt?.toISOString() || null,
      attendeeCount: booking.attendeeCount,
      roomType: booking.roomOptionLabelSnapshot || booking.roomType,
      roomOptionId: booking.roomOptionId,
      inventoryPoolId: booking.roomOption?.inventoryPoolId || null,
      roomUnitId: booking.roomUnitId,
      roomUnitLabel: booking.roomUnit?.label || null,
      bedPreference: booking.bedPreference,
      addons: booking.items.flatMap((item) =>
        item.addon
          ? [
              {
                id: item.addon.id,
                name: item.addon.name,
                quantity: item.quantity,
                totalPricePence: item.totalPricePence,
              },
            ]
          : []
      ),
      dietaryRequirements: booking.dietaryRequirements,
      medicalConditions: booking.medicalConditions,
      mobilityNeeds: booking.mobilityNeeds,
      paymentStatus: booking.paymentStatus,
      bookingStatus: booking.bookingStatus,
      depositPaidPence: booking.depositPaidPence,
      balancePaidPence: booking.balancePaidPence,
      totalPricePence: booking.totalPricePence,
      payInFullDiscountPence: booking.payInFullDiscountPence,
      nonRefundableAmountPence: booking.nonRefundableAmountPence,
      instalments: booking.instalments.map((instalment) => ({
        id: instalment.id,
        sequence: instalment.sequence,
        kind: instalment.kind,
        label: instalment.label,
        amountPence: instalment.amountPence,
        status: instalment.status,
        dueAt: instalment.dueAt?.toISOString() || null,
        paidAt: instalment.paidAt?.toISOString() || null,
      })),
      cancellationRequests: booking.cancellationRequests.map((request) => ({
        id: request.id,
        status: request.status,
        reason: request.reason,
        manualReview: needsRefundReview(request),
        refundableAmountPence: request.refundableAmountPence,
        adminDecisionReason: request.adminDecisionReason,
        requestedAt: request.requestedAt.toISOString(),
        reviewedAt: request.reviewedAt?.toISOString() || null,
        completedAt: request.completedAt?.toISOString() || null,
      })),
      bookedAt: booking.bookedAt.toISOString(),
    })),
  };
}

export type AdminRetreatEarlyBirdRateUpdate = {
  ratePlanId: string;
  earlyBirdPricePence: number | null;
  earlyBirdEndsAt: Date | null;
};

export type AdminRetreatConfigurationUpdate = {
  inventoryPools: Array<{ id: string; totalQuantity: number }>;
  roomOptions: Array<{
    id: string;
    inventoryPoolId: string;
    inventoryUnitsPerBooking: number;
    capacity: number;
  }>;
  payment: {
    depositType: "percentage" | "fixed_amount" | "full_payment";
    depositPercentageBasisPoints: number | null;
    fixedDepositAmountPence: number | null;
    balanceDueDaysBeforeStart: number | null;
  };
};

export type AdminRetreatAccommodationUpdate = {
  capacity: number;
  roomOptions: Array<{ id: string; active: boolean }>;
  ratePlans: Array<{ id: string; active: boolean; totalPricePence: number }>;
};

export async function updateAdminRetreatAccommodation(
  retreatDateId: string,
  input: AdminRetreatAccommodationUpdate
) {
  await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-configuration:${retreatDateId}`);
    const retreatDate = await tx.retreatDate.findUnique({
      where: { id: retreatDateId },
      include: {
        roomOptions: { include: { ratePlans: true } },
        depositRules: { where: { active: true }, orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    if (!retreatDate) throw new Error("NOT_FOUND");
    if (retreatDate.status !== RetreatDateStatus.draft) {
      throw new Error("RETREAT_CONFIGURATION_LOCKED");
    }
    if (!getRetreatEventCapabilities(retreatDate.eventKind).requiresAccommodation) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }
    if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 200) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }

    const optionIds = new Set(retreatDate.roomOptions.map((option) => option.id));
    const ratePlans = retreatDate.roomOptions.flatMap((option) => option.ratePlans);
    const rateIds = new Set(ratePlans.map((rate) => rate.id));
    if (
      input.roomOptions.length !== optionIds.size ||
      input.ratePlans.length !== rateIds.size ||
      new Set(input.roomOptions.map((option) => option.id)).size !== optionIds.size ||
      new Set(input.ratePlans.map((rate) => rate.id)).size !== rateIds.size ||
      input.roomOptions.some((option) => !optionIds.has(option.id)) ||
      input.ratePlans.some(
        (rate) =>
          !rateIds.has(rate.id) ||
          !Number.isInteger(rate.totalPricePence) ||
          rate.totalPricePence < 0
      )
    ) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }

    const optionActiveById = new Map(
      input.roomOptions.map((option) => [option.id, option.active] as const)
    );
    const submittedRateById = new Map(input.ratePlans.map((rate) => [rate.id, rate] as const));
    const activeOptions = retreatDate.roomOptions.filter(
      (option) => optionActiveById.get(option.id) === true
    );
    if (
      activeOptions.length === 0 ||
      activeOptions.some(
        (option) =>
          !option.ratePlans.some((rate) => submittedRateById.get(rate.id)?.active === true)
      )
    ) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }

    for (const rate of ratePlans) {
      const submitted = submittedRateById.get(rate.id)!;
      await tx.retreatRatePlan.update({
        where: { id: rate.id },
        data: {
          totalPricePence: submitted.totalPricePence,
          active: submitted.active,
          ...(rate.earlyBirdPricePence !== null &&
          rate.earlyBirdPricePence >= submitted.totalPricePence
            ? { earlyBirdPricePence: null, earlyBirdEndsAt: null }
            : {}),
        },
      });
    }

    for (const option of retreatDate.roomOptions) {
      const activeRates = option.ratePlans
        .map((rate) => submittedRateById.get(rate.id)!)
        .filter((rate) => rate.active);
      await tx.retreatRoomOption.update({
        where: { id: option.id },
        data: {
          active: optionActiveById.get(option.id) === true,
          pricePence:
            activeRates.length > 0
              ? Math.min(...activeRates.map((rate) => rate.totalPricePence))
              : option.pricePence,
        },
      });
    }

    const activeRatePrices = activeOptions.flatMap((option) =>
      option.ratePlans
        .map((rate) => submittedRateById.get(rate.id)!)
        .filter((rate) => rate.active)
        .map((rate) => rate.totalPricePence)
    );
    const minimumPricePence = Math.min(...activeRatePrices);
    const rule = retreatDate.depositRules[0];
    const depositAmountPence =
      rule?.depositType === RetreatDepositType.percentage
        ? Math.round((minimumPricePence * (rule.depositPercentageBasisPoints || 0)) / 10000)
        : rule?.depositType === RetreatDepositType.fixed_amount
          ? Math.min(rule.fixedDepositAmountPence || 0, minimumPricePence)
          : minimumPricePence;
    await tx.retreatDate.update({
      where: { id: retreatDateId },
      data: {
        capacity: input.capacity,
        pricePence: minimumPricePence,
        depositAmountPence,
        accommodationConfiguredAt: new Date(),
      },
    });
  });

  return getAdminRetreatDetail(retreatDateId);
}

export async function updateAdminRetreatConfiguration(
  retreatDateId: string,
  input: AdminRetreatConfigurationUpdate
) {
  await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-configuration:${retreatDateId}`);
    const retreatDate = await tx.retreatDate.findUnique({
      where: { id: retreatDateId },
      include: {
        inventoryPools: true,
        roomOptions: true,
        depositRules: { where: { active: true } },
      },
    });
    if (!retreatDate) throw new Error("NOT_FOUND");
    if (retreatDate.status !== RetreatDateStatus.draft) {
      throw new Error("RETREAT_CONFIGURATION_LOCKED");
    }
    if (input.inventoryPools.length !== retreatDate.inventoryPools.length) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }
    if (input.roomOptions.length !== retreatDate.roomOptions.length) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }

    const poolIds = new Set(retreatDate.inventoryPools.map((pool) => pool.id));
    const optionIds = new Set(retreatDate.roomOptions.map((option) => option.id));
    if (
      new Set(input.inventoryPools.map((pool) => pool.id)).size !== input.inventoryPools.length ||
      new Set(input.roomOptions.map((option) => option.id)).size !== input.roomOptions.length ||
      input.inventoryPools.some(
        (pool) =>
          !poolIds.has(pool.id) || !Number.isInteger(pool.totalQuantity) || pool.totalQuantity < 1
      ) ||
      input.roomOptions.some(
        (option) =>
          !optionIds.has(option.id) ||
          !poolIds.has(option.inventoryPoolId) ||
          !Number.isInteger(option.inventoryUnitsPerBooking) ||
          option.inventoryUnitsPerBooking < 1 ||
          !Number.isInteger(option.capacity) ||
          option.capacity < 1
      )
    ) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }

    const poolQuantityById = new Map(
      input.inventoryPools.map((pool) => [pool.id, pool.totalQuantity])
    );
    if (
      input.roomOptions.some(
        (option) =>
          option.inventoryUnitsPerBooking > (poolQuantityById.get(option.inventoryPoolId) || 0)
      )
    ) {
      throw new Error("INVALID_RETREAT_INVENTORY");
    }

    for (const pool of input.inventoryPools) {
      await tx.retreatInventoryPool.update({
        where: { id: pool.id },
        data: { totalQuantity: pool.totalQuantity },
      });
    }
    for (const option of input.roomOptions) {
      await tx.retreatRoomOption.update({
        where: { id: option.id },
        data: {
          inventoryPoolId: option.inventoryPoolId,
          inventoryUnitsPerBooking: option.inventoryUnitsPerBooking,
          capacity: option.capacity,
          availableSpots: option.capacity,
          roomUnits: {
            updateMany: { where: {}, data: { inventoryPoolId: option.inventoryPoolId } },
          },
        },
      });
      await tx.retreatRoomUnit.updateMany({
        where: {
          roomOptionId: option.id,
          capacityUnits: { lt: option.inventoryUnitsPerBooking },
        },
        data: { capacityUnits: option.inventoryUnitsPerBooking },
      });
    }

    const payment = input.payment;
    const isFullPayment = payment.depositType === "full_payment";
    if (
      (getRetreatEventCapabilities(retreatDate.eventKind).paymentPolicy === "full_payment" &&
        !isFullPayment) ||
      (payment.depositType === "percentage" &&
        (!Number.isInteger(payment.depositPercentageBasisPoints) ||
          (payment.depositPercentageBasisPoints || 0) < 1 ||
          (payment.depositPercentageBasisPoints || 0) > 10000)) ||
      (payment.depositType === "fixed_amount" &&
        (!Number.isInteger(payment.fixedDepositAmountPence) ||
          (payment.fixedDepositAmountPence || 0) < 0)) ||
      (!isFullPayment &&
        (!Number.isInteger(payment.balanceDueDaysBeforeStart) ||
          (payment.balanceDueDaysBeforeStart || 0) < 0))
    ) {
      throw new Error("INVALID_RETREAT_PAYMENT_RULE");
    }

    const balanceDueDaysBeforeStart = isFullPayment ? null : payment.balanceDueDaysBeforeStart;
    const balanceDueAt =
      balanceDueDaysBeforeStart === null
        ? null
        : new Date(retreatDate.startsAt.getTime() - balanceDueDaysBeforeStart * 86400000);
    const depositAmountPence =
      payment.depositType === "percentage"
        ? Math.round((retreatDate.pricePence * (payment.depositPercentageBasisPoints || 0)) / 10000)
        : payment.depositType === "fixed_amount"
          ? Math.min(payment.fixedDepositAmountPence || 0, retreatDate.pricePence)
          : retreatDate.pricePence;

    await tx.retreatDepositRule.updateMany({
      where: { retreatDateId, active: true },
      data: { active: false },
    });
    await tx.retreatDepositRule.create({
      data: {
        retreatDateId,
        depositType: payment.depositType,
        depositPercentageBasisPoints:
          payment.depositType === "percentage" ? payment.depositPercentageBasisPoints : null,
        fixedDepositAmountPence:
          payment.depositType === "fixed_amount" ? payment.fixedDepositAmountPence : null,
        balanceDueDaysBeforeStart,
        balanceDueAt,
        active: true,
      },
    });
    await tx.retreatDate.update({
      where: { id: retreatDateId },
      data: {
        depositAmountPence,
        balanceDueAt,
        paymentPlanSnapshotJson: {
          depositType: payment.depositType,
          depositPercentageBasisPoints:
            payment.depositType === "percentage" ? payment.depositPercentageBasisPoints : null,
          fixedDepositAmountPence:
            payment.depositType === "fixed_amount" ? payment.fixedDepositAmountPence : null,
          balanceDueDaysBeforeStart,
        },
      },
    });
  });

  return getAdminRetreatDetail(retreatDateId);
}

export async function assignAdminRetreatRoomUnit(input: {
  retreatDateId: string;
  bookingId: string;
  roomUnitId: string | null;
  actorUserId: string;
}) {
  const previousRoomUnitId = await db.$transaction(async (tx) => {
    await lockRetreatResource(tx, `retreat-booking-room:${input.bookingId}`);
    const booking = await tx.retreatBooking.findFirst({
      where: { id: input.bookingId, retreatDateId: input.retreatDateId },
      select: {
        id: true,
        roomOptionId: true,
        roomUnitId: true,
        bookingStatus: true,
        roomOption: { select: { inventoryPoolId: true, inventoryUnitsPerBooking: true } },
        items: {
          where: {
            itemType: {
              in: [RetreatBookingItemType.accommodation, RetreatBookingItemType.online_live_place],
            },
          },
          select: { inventoryPoolId: true, quantity: true },
        },
      },
    });
    if (!booking) throw new Error("NOT_FOUND");
    if (!ACTIVE_RETREAT_BOOKING_STATUSES.includes(booking.bookingStatus)) {
      throw new Error("BOOKING_NOT_ACTIVE");
    }

    if (input.roomUnitId) {
      if (!booking.roomOptionId) throw new Error("ROOM_ASSIGNMENT_INVALID");
      await lockRetreatResource(tx, `retreat-room-unit:${input.roomUnitId}`);
      const roomUnit = await tx.retreatRoomUnit.findFirst({
        where: {
          id: input.roomUnitId,
          retreatDateId: input.retreatDateId,
          OR: [
            { roomOptionId: booking.roomOptionId },
            ...(booking.roomOption?.inventoryPoolId
              ? [{ inventoryPoolId: booking.roomOption.inventoryPoolId }]
              : []),
          ],
          status: { not: "unavailable" },
        },
        include: {
          bookings: {
            where: {
              id: { not: booking.id },
              bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES },
            },
            select: {
              id: true,
              roomOption: { select: { inventoryUnitsPerBooking: true } },
              items: {
                where: {
                  itemType: {
                    in: [
                      RetreatBookingItemType.accommodation,
                      RetreatBookingItemType.online_live_place,
                    ],
                  },
                },
                select: { quantity: true },
              },
            },
          },
        },
      });
      if (!roomUnit) throw new Error("ROOM_ASSIGNMENT_INVALID");
      const requestedUnits = Math.max(
        booking.items.reduce((sum, item) => sum + item.quantity, 0) ||
          booking.roomOption?.inventoryUnitsPerBooking ||
          1,
        1
      );
      const occupiedUnits = roomUnit.bookings.reduce(
        (sum, assignedBooking) =>
          sum +
          Math.max(
            assignedBooking.items.reduce((itemSum, item) => itemSum + item.quantity, 0) ||
              assignedBooking.roomOption?.inventoryUnitsPerBooking ||
              1,
            1
          ),
        0
      );
      if (occupiedUnits + requestedUnits > roomUnit.capacityUnits) {
        throw new Error("ROOM_UNIT_UNAVAILABLE");
      }
    }

    const previous = booking.roomUnitId;
    await tx.retreatBooking.update({
      where: { id: booking.id },
      data: { roomUnitId: input.roomUnitId },
    });

    const affectedRoomUnitIds = [previous, input.roomUnitId].filter((value): value is string =>
      Boolean(value)
    );
    for (const roomUnitId of new Set(affectedRoomUnitIds)) {
      const [unit, activeBookings] = await Promise.all([
        tx.retreatRoomUnit.findUnique({
          where: { id: roomUnitId },
          select: { capacityUnits: true, status: true },
        }),
        tx.retreatBooking.findMany({
          where: {
            roomUnitId,
            bookingStatus: { in: ACTIVE_RETREAT_BOOKING_STATUSES },
          },
          select: {
            roomOption: { select: { inventoryUnitsPerBooking: true } },
            items: {
              where: {
                itemType: {
                  in: [
                    RetreatBookingItemType.accommodation,
                    RetreatBookingItemType.online_live_place,
                  ],
                },
              },
              select: { quantity: true },
            },
          },
        }),
      ]);
      if (unit && unit.status !== "unavailable") {
        const occupiedUnits = activeBookings.reduce(
          (sum, activeBooking) =>
            sum +
            Math.max(
              activeBooking.items.reduce((itemSum, item) => itemSum + item.quantity, 0) ||
                activeBooking.roomOption?.inventoryUnitsPerBooking ||
                1,
              1
            ),
          0
        );
        await tx.retreatRoomUnit.update({
          where: { id: roomUnitId },
          data: { status: occupiedUnits >= unit.capacityUnits ? "assigned" : "available" },
        });
      }
    }
    return previous;
  });

  await createAdminActionLog({
    actorUserId: input.actorUserId,
    actionType: "retreat_room_assignment_updated",
    targetType: "retreat_booking",
    targetId: input.bookingId,
    metadataJson: { previousRoomUnitId, roomUnitId: input.roomUnitId },
  });
  return getAdminRetreatDetail(input.retreatDateId);
}

export async function updateAdminRetreatEarlyBirdRates(
  retreatDateId: string,
  updates: AdminRetreatEarlyBirdRateUpdate[]
) {
  if (updates.length === 0) throw new Error("EARLY_BIRD_RATES_REQUIRED");
  if (new Set(updates.map((update) => update.ratePlanId)).size !== updates.length) {
    throw new Error("INVALID_EARLY_BIRD");
  }

  await db.$transaction(async (tx) => {
    const retreatDate = await tx.retreatDate.findUnique({
      where: { id: retreatDateId },
      select: {
        id: true,
        startsAt: true,
        status: true,
        roomOptions: {
          select: {
            ratePlans: {
              select: {
                id: true,
                totalPricePence: true,
                earlyBirdPricePence: true,
                earlyBirdEndsAt: true,
              },
            },
          },
        },
      },
    });
    if (!retreatDate) throw new Error("NOT_FOUND");

    const ratePlanById = new Map(
      retreatDate.roomOptions
        .flatMap((roomOption) => roomOption.ratePlans)
        .map((plan) => [plan.id, plan])
    );

    for (const update of updates) {
      const ratePlan = ratePlanById.get(update.ratePlanId);
      if (!ratePlan) throw new Error("INVALID_EARLY_BIRD");

      if (
        retreatDate.status !== RetreatDateStatus.draft &&
        ratePlan.earlyBirdPricePence !== null &&
        !canExtendPublishedEarlyBirdRate({
          existingPricePence: ratePlan.earlyBirdPricePence,
          existingEndsAt: ratePlan.earlyBirdEndsAt,
          submittedPricePence: update.earlyBirdPricePence,
          submittedEndsAt: update.earlyBirdEndsAt,
          retreatStartsAt: retreatDate.startsAt,
        })
      ) {
        throw new Error("RETREAT_PRICING_LOCKED");
      }

      const hasPrice = update.earlyBirdPricePence !== null;
      const hasEndDate = update.earlyBirdEndsAt !== null;
      if (hasPrice !== hasEndDate) throw new Error("INVALID_EARLY_BIRD");
      if (
        hasPrice &&
        (!Number.isSafeInteger(update.earlyBirdPricePence) ||
          !Number.isFinite(update.earlyBirdEndsAt!.getTime()) ||
          update.earlyBirdPricePence! < 0 ||
          update.earlyBirdPricePence! >= ratePlan.totalPricePence ||
          update.earlyBirdEndsAt! >= retreatDate.startsAt)
      ) {
        throw new Error("INVALID_EARLY_BIRD");
      }
    }

    await Promise.all(
      updates.map((update) =>
        tx.retreatRatePlan.update({
          where: { id: update.ratePlanId },
          data: {
            earlyBirdPricePence: update.earlyBirdPricePence,
            earlyBirdEndsAt: update.earlyBirdEndsAt,
          },
        })
      )
    );
  });

  return getAdminRetreatDetail(retreatDateId);
}

export type AdminRetreatAddonInput = {
  name: string;
  description?: string | null;
  pricePence: number;
  totalQuantity?: number | null;
};

function validateAdminRetreatAddonInput(input: AdminRetreatAddonInput) {
  const name = normalizeText(input.name, 120);
  const description = input.description ? normalizeText(input.description, 500) : null;
  const totalQuantity = input.totalQuantity ?? null;
  if (
    !name ||
    !Number.isInteger(input.pricePence) ||
    input.pricePence < 0 ||
    (totalQuantity !== null && (!Number.isInteger(totalQuantity) || totalQuantity < 1))
  ) {
    throw new Error("INVALID_RETREAT_ADDON");
  }
  return { name, description, pricePence: input.pricePence, totalQuantity };
}

export async function createAdminRetreatAddon(
  retreatDateId: string,
  input: AdminRetreatAddonInput
) {
  const validated = validateAdminRetreatAddonInput(input);
  await db.$transaction(async (tx) => {
    const retreatDate = await tx.retreatDate.findUnique({
      where: { id: retreatDateId },
      select: { id: true, status: true, currency: true },
    });
    if (!retreatDate) throw new Error("NOT_FOUND");
    if (retreatDate.status !== RetreatDateStatus.draft) {
      throw new Error("RETREAT_ADDONS_LOCKED");
    }

    const inventoryPool =
      validated.totalQuantity === null
        ? null
        : await tx.retreatInventoryPool.create({
            data: {
              retreatDateId,
              inventoryType: RetreatInventoryType.addon,
              name: validated.name,
              totalQuantity: validated.totalQuantity,
            },
          });
    await tx.retreatAddon.create({
      data: {
        retreatDateId,
        inventoryPoolId: inventoryPool?.id || null,
        name: validated.name,
        description: validated.description,
        pricePence: validated.pricePence,
        currency: retreatDate.currency,
      },
    });
  });
  return getAdminRetreatDetail(retreatDateId);
}

export async function removeAdminRetreatAddon(retreatDateId: string, addonId: string) {
  await db.$transaction(async (tx) => {
    const addon = await tx.retreatAddon.findFirst({
      where: { id: addonId, retreatDateId },
      include: { retreatDate: { select: { status: true } }, bookingItems: { take: 1 } },
    });
    if (!addon) throw new Error("NOT_FOUND");
    if (addon.retreatDate.status !== RetreatDateStatus.draft || addon.bookingItems.length > 0) {
      throw new Error("RETREAT_ADDONS_LOCKED");
    }
    await tx.retreatAddon.delete({ where: { id: addon.id } });
    if (addon.inventoryPoolId) {
      await tx.retreatInventoryPool.delete({ where: { id: addon.inventoryPoolId } });
    }
  });
  return getAdminRetreatDetail(retreatDateId);
}
