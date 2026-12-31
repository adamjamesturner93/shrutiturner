import {
  stirlingDateId,
  stirlingGiftTerms,
  retreatGiftCode,
  publishedStirlingTerms,
} from "@/lib/retreats/stirling";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const db = {
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  retreatDate: { findUnique: vi.fn(), findFirstOrThrow: vi.fn(), findMany: vi.fn() },
  retreatRoomOption: { findUnique: vi.fn() },
  retreatBookingItem: { update: vi.fn() },
  retreatBookingInstalment: {
    findUnique: vi.fn(),
    updateMany: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  retreatRefund: { findMany: vi.fn() },
  retreatBooking: {
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    count: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  giftCancellationRequest: { findUnique: vi.fn(), update: vi.fn() },
  giftPurchase: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  guestAcceptanceEvent: { createMany: vi.fn() },
};
// The Stirling deposit closes on 8 March 2027, so these tests set the time themselves.
const clock = { now: new Date() };
vi.mock("@/lib/testing/clock", () => ({ appNow: () => clock.now }));
const paymentResolve = vi.fn();
vi.mock("@/lib/retreats/workshop-payment", () => ({
  getWorkshopPayment: (...args: unknown[]) => paymentResolve(...args),
}));
const stripeCreate = vi.fn();
const promotionResolve = vi.fn();
vi.mock("@/lib/retreats/workshop-discounts", () => ({
  workshopStripeProduct: (...args: unknown[]) => promotionResolve(...args),
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/billing/stripe-client", () => ({
  getStripeClient: () => ({ checkout: { sessions: { create: stripeCreate } } }),
}));
vi.mock("@/lib/legal/policy-service", () => ({
  getCurrentPolicyVersions: async (types: string[]) =>
    types.map((type) => ({ id: type, version: "1" })),
}));
vi.mock("@/lib/postmark/client", () => ({ sendPostmarkReactEmail: vi.fn() }));
vi.mock("@/lib/billing/dispute-service", () => ({
  assertNoResourceDisputeHold: vi.fn(),
  assertNoUserCheckoutDisputeHold: vi.fn(),
}));
const {
  createRetreatBalanceCheckout,
  createRetreatCheckout,
  getAdminRetreatSummaries,
  processRetreatCheckoutCompleted,
} = await import("@/lib/retreats/service");

const input = {
  retreatSlug: "test-retreat",
  retreatDateId: "date-1",
  roomOptionId: "private-room",
  guestCount: 2,
  purchaseMode: "self" as const,
  paymentOption: "pay_in_full" as const,
  purchaserFirstName: "Test",
  purchaserLastName: "Guest",
  purchaserEmail: "test@example.com",
  acceptedTermsVersion: "1",
  acceptedHealthWaiverVersion: "1",
  acceptedHealthDataVersion: "1",
};
const room = {
  id: "room-1",
  active: true,
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  externalRoomOptionId: "private-room",
  label: "Convertible private room",
  roomType: "private",
  bookingUnit: "whole_room",
  inventoryUnitsPerBooking: 1,
  inventoryPoolId: null,
  guestsIncluded: 1,
  capacity: 2,
  pricePence: 52500,
  allowedGuestCountsJson: [1, 2],
  venueRoomGroup: { bedSetup: "convertible_double_twin" },
  ratePlans: [
    { id: "rate-1", guestCount: 1, totalPricePence: 52500, active: true },
    { id: "rate-2", guestCount: 2, totalPricePence: 91000, active: true },
  ],
};
const date = {
  id: "date-db",
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  externalDateId: "date-1",
  status: "open",
  retreatType: "in_person",
  startsAt: new Date("2030-09-18T15:00:00Z"),
  endsAt: new Date("2030-09-20T13:00:00Z"),
  retreatTitleSnapshot: "Test retreat",
  currency: "GBP",
  capacity: 10,
  pricePence: 52500,
  roomOptions: [room],
  payInFullDiscountEnabled: true,
  payInFullDiscountPercent: 5,
  payInFullDiscountCapPence: 5000,
  depositRules: [{ active: true, depositType: "percentage", depositPercentageBasisPoints: 2500 }],
  addons: [],
  bookings: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  clock.now = new Date("2027-01-15T12:00:00Z");
  db.retreatRefund.findMany.mockResolvedValue([]);
  db.$transaction.mockImplementation((callback: (tx: typeof db) => Promise<unknown>) =>
    callback(db)
  );
  db.retreatDate.findFirstOrThrow.mockResolvedValue(date);
  db.retreatDate.findUnique.mockResolvedValue(date);
  db.retreatRoomOption.findUnique.mockResolvedValue(room);
  db.retreatBooking.count.mockResolvedValue(0);
  db.giftPurchase.count.mockResolvedValue(0);
  db.retreatBooking.aggregate.mockResolvedValue({ _sum: { attendeeCount: 0 } });
  db.giftPurchase.aggregate.mockResolvedValue({ _sum: { retreatGuestCount: 0 } });
  db.retreatBooking.create.mockResolvedValue({ id: "booking-1" });
  db.giftPurchase.create.mockResolvedValue({ id: "gift-1" });
  stripeCreate.mockResolvedValue({ id: "checkout-1", url: "https://checkout.stripe.test/1" });
});

describe("bed preference booking persistence", () => {
  it("rejects a quote if venue inventory changed while checkout was reserving capacity", async () => {
    db.retreatDate.findUnique.mockResolvedValue({
      ...date,
      updatedAt: new Date("2026-01-02T00:00:00Z"),
    });
    await expect(createRetreatCheckout({ ...input, bedPreference: "twin" })).rejects.toThrow(
      "ROOM_OPTION_UNAVAILABLE"
    );
    expect(db.retreatBooking.create).not.toHaveBeenCalled();
    expect(stripeCreate).not.toHaveBeenCalled();
  });
  it("requires different email addresses for two guests", async () => {
    await expect(
      createRetreatCheckout({
        ...input,
        bedPreference: "twin",
        guestTwoEmail: " TEST@example.com ",
      })
    ).rejects.toThrow("SECOND_GUEST_EMAIL_MUST_DIFFER");
    expect(db.retreatBooking.create).not.toHaveBeenCalled();
    expect(stripeCreate).not.toHaveBeenCalled();
  });
  it.each(["double", "twin"])(
    "stores %s while consuming one room at the same two-guest price",
    async (bedPreference) => {
      await createRetreatCheckout({ ...input, bedPreference });
      expect(db.retreatBooking.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            bedPreference,
            attendeeCount: 2,
            totalPricePence: 91000,
            items: {
              create: [
                expect.objectContaining({
                  roomOptionId: "room-1",
                  quantity: 1,
                  guestCount: 2,
                  totalPricePence: 91000,
                }),
              ],
            },
          }),
        })
      );
    }
  );
  it("rejects a missing preference before creating a booking or payment", async () => {
    await expect(createRetreatCheckout(input)).rejects.toThrow("RETREAT_BED_PREFERENCE_REQUIRED");
    expect(db.retreatBooking.create).not.toHaveBeenCalled();
    expect(stripeCreate).not.toHaveBeenCalled();
  });
  it("retains the choice on a gift purchase for later redemption", async () => {
    await createRetreatCheckout({
      ...input,
      bedPreference: "twin",
      purchaseMode: "gift",
      recipientFirstName: "Gift",
      recipientLastName: "Guest",
      recipientEmail: "gift@example.com",
    });
    expect(db.giftPurchase.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          retreatBedPreference: "twin",
          retreatGuestCount: 2,
          totalPaidPence: 91000,
        }),
      })
    );
  });
});

describe("admin price summary", () => {
  it("distinguishes varied room prices from a single-price workshop", async () => {
    db.retreatDate.findMany.mockResolvedValue([
      date,
      {
        ...date,
        id: "workshop",
        roomOptions: [{ pricePence: 3500, ratePlans: [{ guestCount: 1, totalPricePence: 3500 }] }],
      },
    ]);
    const results = await getAdminRetreatSummaries();
    expect(results[0]).toMatchObject({ currentPricePence: 52500, priceVaries: true });
    expect(results[1]).toMatchObject({ currentPricePence: 3500, priceVaries: false });
    expect(db.retreatDate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          roomOptions: expect.objectContaining({ where: { active: true } }),
        }),
      })
    );
  });
});

describe("workshop promotion checkout", () => {
  it.each(["self", "gift"] as const)(
    "enables Stripe code entry for a %s workshop without pre-applying a discount",
    async (purchaseMode) => {
      const workshopDate = {
        ...date,
        eventKind: "in_person_workshop",
        depositRules: [{ active: true, depositType: "full_payment" }],
      };
      db.retreatDate.findFirstOrThrow.mockResolvedValue(workshopDate);
      db.retreatDate.findUnique.mockResolvedValue(workshopDate);
      promotionResolve.mockResolvedValue("prod_workshop");
      await createRetreatCheckout({
        ...input,
        purchaseMode,
        guestCount: 1,
        recipientFirstName: "Gift",
        recipientLastName: "Guest",
        recipientEmail: "gift@example.com",
      });
      expect(stripeCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          allow_promotion_codes: true,
          metadata: expect.objectContaining({ workshopDiscountVersion: "2" }),
          line_items: [
            expect.objectContaining({
              price_data: expect.objectContaining({ product: "prod_workshop", unit_amount: 52500 }),
            }),
          ],
        })
      );
      const create = purchaseMode === "gift" ? db.giftPurchase.create : db.retreatBooking.create;
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            originalTotalPence: 52500,
            ...(purchaseMode === "gift"
              ? { totalPaidPence: 52500 }
              : { totalPricePence: 52500, balanceAmountPence: 0 }),
          }),
        })
      );
    }
  );
});

describe("Stripe workshop settlement", () => {
  const event = {
    id: "cs",
    metadata: { kind: "retreat_instalment", bookingId: "booking-1", workshopDiscountVersion: "2" },
    payment_status: "paid",
  } as unknown as Stripe.Checkout.Session;
  it.each([2800, 0])("settles the actual %i pence amount before fulfilment", async (total) => {
    db.retreatBooking.findUnique.mockReset();
    db.retreatBooking.findUnique
      .mockResolvedValueOnce({
        id: "booking-1",
        currency: "GBP",
        stripeDepositSessionId: "cs",
        totalPricePence: 3500,
        originalTotalPence: 3500,
        items: [{ id: "item", unitPricePence: 3500, quantity: 1 }],
        retreatDate: { ...date, retreatType: "online", stripeWorkshopProductId: "prod" },
      })
      .mockResolvedValue(null);
    db.retreatBooking.findUniqueOrThrow.mockResolvedValue({
      id: "booking-1",
      bookingStatus: "pending",
      createdAt: new Date(),
      items: [],
      retreatDate: date,
      instalments: [{ id: "instalment", sequence: 1, status: "pending" }],
    });
    paymentResolve.mockResolvedValue({
      totalPence: total,
      originalTotalPence: 3500,
      promotionDiscountPence: 3500 - total,
      promotionCodeSnapshot: "SAVE",
      stripePromotionCodeId: "promo",
      items: [{ id: "item", totalPence: total }],
    });
    db.retreatBookingInstalment.updateMany.mockResolvedValue({ count: 1 });
    db.retreatBookingInstalment.findMany.mockResolvedValue([
      { status: "paid", kind: "full_payment", amountPence: total },
    ]);
    expect(await processRetreatCheckoutCompleted(event)).toBe(true);
    expect(db.retreatBookingInstalment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amountPence: total, status: "paid" }),
      })
    );
    expect(db.retreatBooking.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          totalPricePence: total,
          balanceAmountPence: 0,
          paymentStatus: "paid_in_full",
          promotionDiscountPence: 3500 - total,
          nonRefundableAmountPence: total ? 1000 : 0,
        }),
      })
    );
    expect(db.retreatBookingItem.update).toHaveBeenCalledWith({
      where: { id: "item" },
      data: { totalPricePence: total },
    });
  });
  it("does not apply a repeated webhook twice", async () => {
    db.retreatBooking.findUnique.mockResolvedValue({
      id: "booking-1",
      currency: "GBP",
      items: [],
      retreatDate: date,
    });
    db.retreatBooking.findUniqueOrThrow.mockResolvedValue({
      id: "booking-1",
      bookingStatus: "paid_in_full",
      items: [],
      retreatDate: date,
      instalments: [{ id: "instalment", sequence: 1, status: "paid" }],
    });
    paymentResolve.mockResolvedValue({ totalPence: 0, items: [] });
    expect(await processRetreatCheckoutCompleted(event)).toBe(true);
    expect(db.retreatBooking.update).not.toHaveBeenCalled();
    expect(db.retreatBookingItem.update).not.toHaveBeenCalled();
  });
});

describe("discounted workshop gift settlement", () => {
  it.each([2800, 0])("records the %i pence gift payment before redemption", async (total) => {
    const { processGiftPurchaseCheckoutCompleted } = await import("@/lib/gifts/service");
    db.giftPurchase.findUnique.mockReset();
    db.giftPurchase.findUnique
      .mockResolvedValueOnce({
        id: "gift-1",
        status: "pending_payment",
        deliveryEmailSentAt: new Date(),
        currency: "GBP",
        totalPaidPence: 3500,
        originalTotalPence: 3500,
        stripeCheckoutSessionId: "cs",
        retreatDate: { ...date, retreatType: "online", stripeWorkshopProductId: "prod" },
      })
      .mockResolvedValue(null);
    paymentResolve.mockResolvedValue({
      totalPence: total,
      originalTotalPence: 3500,
      promotionDiscountPence: 3500 - total,
      promotionCodeSnapshot: "SAVE",
      stripePromotionCodeId: "promo",
    });
    db.giftPurchase.findUniqueOrThrow.mockResolvedValue({
      id: "gift-1",
      status: "pending_payment",
      retreatDate: date,
    });
    db.giftPurchase.updateMany.mockResolvedValue({ count: 1 });
    const event = {
      id: "cs",
      metadata: { kind: "retreat_gift", giftPurchaseId: "gift-1", workshopDiscountVersion: "2" },
    } as unknown as Stripe.Checkout.Session;
    expect(await processGiftPurchaseCheckoutCompleted(event)).toBe(true);
    expect(db.giftPurchase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "gift-1", status: { in: ["pending_payment", "expired"] } },
        data: expect.objectContaining({
          status: "purchased",
          totalPaidPence: total,
          promotionDiscountPence: 3500 - total,
          nonRefundableAmountPence: total ? 1000 : 0,
        }),
      })
    );
  });
  it("does not revert a redeemed gift on a repeated webhook", async () => {
    const { processGiftPurchaseCheckoutCompleted } = await import("@/lib/gifts/service");
    db.giftPurchase.findUnique.mockResolvedValue({
      id: "gift-1",
      status: "redeemed",
      deliveryEmailSentAt: new Date(),
    });
    db.giftPurchase.updateMany.mockResolvedValue({ count: 0 });
    const event = {
      id: "cs",
      metadata: { kind: "retreat_gift", giftPurchaseId: "gift-1" },
    } as unknown as Stripe.Checkout.Session;
    expect(await processGiftPurchaseCheckoutCompleted(event)).toBe(true);
    expect(db.giftPurchase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "gift-1", status: { in: ["pending_payment", "expired"] } },
      })
    );
    expect(db.giftPurchase.update).not.toHaveBeenCalled();
  });
});

describe("online pair tickets", () => {
  const details = {
    ...input,
    guestTwoFirstName: "Sam",
    guestTwoLastName: "Lee",
    guestTwoEmail: "sam@example.com",
    deliveryTarget: "buyer" as const,
  };
  beforeEach(() => {
    const ticket = {
      ...room,
      bookingUnit: "online_live_place",
      ratePlans: room.ratePlans.map((rate) => ({
        ...rate,
        totalPricePence: rate.guestCount === 1 ? 3500 : 5000,
      })),
    };
    const workshop = {
      ...date,
      eventKind: "online_workshop",
      retreatType: "online",
      roomOptions: [ticket],
      depositRules: [{ active: true, depositType: "full_payment" }],
    };
    db.retreatDate.findFirstOrThrow.mockResolvedValue(workshop);
    db.retreatDate.findUnique.mockResolvedValue(workshop);
    db.retreatRoomOption.findUnique.mockResolvedValue(ticket);
    promotionResolve.mockResolvedValue("prod_workshop");
  });
  it("reserves both places and charges the pair total once with promo codes enabled", async () => {
    await createRetreatCheckout(details);
    expect(stripeCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        allow_promotion_codes: true,
        line_items: [
          expect.objectContaining({
            quantity: 1,
            price_data: expect.objectContaining({ unit_amount: 5000 }),
          }),
        ],
      })
    );
    expect(db.retreatBooking.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          attendeeCount: 2,
          totalPricePence: 5000,
          paymentPlanSnapshotJson: expect.objectContaining({ invitationDelivery: "buyer" }),
          attendees: {
            create: [
              expect.objectContaining({ isPrimary: true }),
              // The buyer shares the link, so any address typed earlier is not kept.
              expect.objectContaining({
                email: "",
                isPrimary: false,
                claimToken: expect.stringMatching(/^[a-f0-9]{32}$/),
              }),
            ],
          },
        }),
      })
    );
  });
  it("emails the guest directly only when their address is given", async () => {
    await createRetreatCheckout({ ...details, deliveryTarget: "recipient" });
    const booking = db.retreatBooking.create.mock.calls[0][0].data;
    expect(booking.guestTwoEmail).toBe("sam@example.com");
    expect(booking.paymentPlanSnapshotJson.invitationDelivery).toBe("recipient");
    expect(booking.attendees.create[1].email).toBe("sam@example.com");
  });
  it.each([
    ["no name", { guestTwoFirstName: " " }],
    ["no email to send to", { deliveryTarget: "recipient" as const, guestTwoEmail: "" }],
    ["an unusable email", { deliveryTarget: "recipient" as const, guestTwoEmail: "sam" }],
  ])("rejects a pair with %s before payment", async (_, change) => {
    await expect(createRetreatCheckout({ ...details, ...change })).rejects.toThrow(
      "SECOND_GUEST_REQUIRED"
    );
    expect(stripeCreate).not.toHaveBeenCalled();
  });
  it("returns a cancelled payment to the same choices without personal details", async () => {
    await createRetreatCheckout(details);
    const url = new URL(stripeCreate.mock.calls[0][0].cancel_url);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      date: "date-1",
      room: "private-room",
      guests: "2",
      checkout: "cancelled",
      hold: expect.stringMatching(/^booking-1\.[0-9a-f]{32}$/),
    });
  });
  it.each([
    ["one person", 3500, 1],
    ["two people", 5000, 2],
  ])("checks the %s payment against the amount charged once", async (_, price, places) => {
    paymentResolve.mockRejectedValue(new Error("stop after the check"));
    db.retreatBooking.findUnique.mockResolvedValue({
      id: "booking-1",
      stripeDepositSessionId: "cs",
      currency: "GBP",
      originalTotalPence: price,
      totalPricePence: price,
      retreatDate: { stripeWorkshopProductId: "prod" },
      items: [{ id: "ticket", addonId: null, unitPricePence: price, quantity: places }],
    });
    await expect(
      processRetreatCheckoutCompleted({
        id: "cs",
        metadata: {
          kind: "retreat_instalment",
          bookingId: "booking-1",
          workshopDiscountVersion: "2",
        },
      } as unknown as Stripe.Checkout.Session)
    ).rejects.toThrow("stop after the check");
    expect(paymentResolve).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [{ id: "ticket", addonId: null, originalPence: price }],
      })
    );
  });
  it("requires two remaining places", async () => {
    db.retreatBooking.aggregate.mockResolvedValue({ _sum: { attendeeCount: 9 } });
    await expect(createRetreatCheckout(details)).rejects.toThrow("RETREAT_CAPACITY_UNAVAILABLE");
    expect(stripeCreate).not.toHaveBeenCalled();
  });
});

describe("Stirling gift cancellation review", () => {
  it("saves the deadline at checkout for a two-guest room paid in full", async () => {
    const occurrence = {
      ...date,
      externalDateId: stirlingDateId,
      startsAt: new Date("2027-06-11T14:00Z"),
      endsAt: new Date("2027-06-13T12:00Z"),
    };
    db.retreatDate.findFirstOrThrow.mockResolvedValue(occurrence);
    db.retreatDate.findUnique.mockResolvedValue(occurrence);
    await createRetreatCheckout({
      ...input,
      retreatDateId: stirlingDateId,
      bedPreference: "twin",
      purchaseMode: "gift",
      recipientFirstName: "Test",
      recipientLastName: "Guest",
      recipientEmail: "gift@example.com",
    });
    const gift = db.giftPurchase.create.mock.calls[0][0].data;
    expect(gift).toMatchObject({ totalPaidPence: 91000, nonRefundableAmountPence: 0 });
    expect(stirlingGiftTerms(gift.code, occurrence)).toMatchObject({
      giftTermsVersion: 2,
      depositRefundThrough: "2027-03-08",
      notice: publishedStirlingTerms.paidInFullNotice,
    });
  });
  it.each(["deposit", "pay_in_full"] as const)(
    "gives a new %s booking the published deadline, whatever dates are stored",
    async (paymentOption) => {
      const occurrence = {
        ...date,
        externalDateId: stirlingDateId,
        startsAt: new Date("2027-06-11T14:00Z"),
        endsAt: new Date("2027-06-13T12:00Z"),
        balanceDueAt: new Date("2027-04-16T14:00Z"),
        paymentPlanSnapshotJson: {
          instalments: [{ percent: 50 }, { percent: 50, dueDaysBeforeStart: 30 }],
        },
      };
      db.retreatDate.findFirstOrThrow.mockResolvedValue(occurrence);
      db.retreatDate.findUnique.mockResolvedValue(occurrence);
      await createRetreatCheckout({
        ...input,
        retreatDateId: stirlingDateId,
        bedPreference: "twin",
        paymentOption,
      });
      const booking = db.retreatBooking.create.mock.calls[0][0].data;
      const deadline = new Date("2027-03-08T23:59:59.999Z");
      expect(booking.balanceDueAt).toEqual(deadline);
      expect(booking.nonRefundableAmountPence).toBe(0);
      expect(booking.refundPolicySnapshotJson).toMatchObject({
        depositRefundThrough: "2027-03-08",
        basisPoints: 2500,
        notice: publishedStirlingTerms.notice,
        paidInFullNotice: publishedStirlingTerms.paidInFullNotice,
      });
      expect(booking.instalments.create).toMatchObject(
        paymentOption === "deposit"
          ? [
              { amountPence: 22750, dueAt: null },
              { amountPence: 68250, dueAt: deadline },
            ]
          : [{ amountPence: 91000, dueAt: null }]
      );
    }
  );
  it("rechecks the deposit deadline as the payment page is made", async () => {
    const occurrence = {
      ...date,
      externalDateId: stirlingDateId,
      startsAt: new Date("2027-06-11T14:00Z"),
      endsAt: new Date("2027-06-13T12:00Z"),
    };
    db.retreatDate.findFirstOrThrow.mockResolvedValue(occurrence);
    db.retreatDate.findUnique.mockResolvedValue(occurrence);
    // The deposit is allowed, then time passes while the booking is saved.
    const depositSavedAt = async (time: string) => {
      clock.now = new Date("2027-03-08T23:28:59.999Z");
      db.retreatBooking.create.mockImplementationOnce(async () => {
        clock.now = new Date(time);
        return { id: "booking-1" };
      });
      return createRetreatCheckout({
        ...input,
        retreatDateId: stirlingDateId,
        bedPreference: "twin",
        paymentOption: "deposit",
      });
    };
    const before = Date.now();
    await depositSavedAt("2027-03-08T23:29:01.499Z");
    const open = stripeCreate.mock.calls[0][0].expires_at * 1000 - before;
    expect(open).toBeGreaterThan(30 * 60_000);
    expect(open).toBeLessThan(30 * 60_000 + 59_500);

    stripeCreate.mockClear();
    db.retreatBooking.findUnique.mockResolvedValue({ retreatDateId: "date-1" });
    db.retreatBooking.updateMany.mockResolvedValue({ count: 1 });
    await expect(depositSavedAt("2027-03-08T23:29:55Z")).rejects.toThrow("RETREAT_DEPOSIT_CLOSED");
    expect(stripeCreate).not.toHaveBeenCalled();
    expect(db.retreatBooking.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "booking-1", bookingStatus: "pending" }),
        data: expect.objectContaining({ bookingStatus: "cancelled" }),
      })
    );
  });
  describe("once the Stirling deposit deadline has passed", () => {
    beforeEach(() => {
      clock.now = new Date("2027-03-09T00:00:00Z");
      const occurrence = {
        ...date,
        externalDateId: stirlingDateId,
        startsAt: new Date("2027-06-11T14:00Z"),
        endsAt: new Date("2027-06-13T12:00Z"),
      };
      db.retreatDate.findFirstOrThrow.mockResolvedValue(occurrence);
      db.retreatDate.findUnique.mockResolvedValue(occurrence);
    });
    const late = { ...input, retreatDateId: stirlingDateId, bedPreference: "twin" as const };

    it("refuses a deposit without charging or reserving anything", async () => {
      await expect(createRetreatCheckout({ ...late, paymentOption: "deposit" })).rejects.toThrow(
        "RETREAT_DEPOSIT_CLOSED"
      );
      expect(db.retreatBooking.create).not.toHaveBeenCalled();
      expect(stripeCreate).not.toHaveBeenCalled();
    });
    it("takes the whole price and records that no deposit terms applied", async () => {
      await createRetreatCheckout(late);
      const booking = db.retreatBooking.create.mock.calls[0][0].data;
      expect(booking).toMatchObject({ depositAmountPence: 91000, balanceAmountPence: 0 });
      expect(booking.refundPolicySnapshotJson).toMatchObject({ fullPaymentOnly: true });
      expect(booking.instalments.create).toMatchObject([{ amountPence: 91000, dueAt: null }]);
      expect(stripeCreate.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(91000);
    });
    it("still sells a gift, with the later terms", async () => {
      await createRetreatCheckout({
        ...late,
        purchaseMode: "gift",
        recipientFirstName: "Test",
        recipientLastName: "Guest",
        recipientEmail: "gift@example.com",
      });
      const gift = db.giftPurchase.create.mock.calls[0][0].data;
      expect(gift).toMatchObject({ totalPaidPence: 91000 });
      expect(stirlingGiftTerms(gift.code, { externalDateId: stirlingDateId })).toMatchObject({
        giftTermsVersion: 3,
      });
    });
  });
  it.each([undefined, 22749, 91001])(
    "rejects an invalid reviewed amount %s even after the deadline",
    async (reviewedAmountPence) => {
      const { approveGiftCancellation } = await import("@/lib/gifts/service");
      db.giftCancellationRequest.findUnique.mockResolvedValue({
        status: "requested",
        policySnapshotJson: { manualReview: true },
        refundableAmountPence: 22750,
        giftPurchase: { totalPaidPence: 91000, refundedAmountPence: 0 },
      });
      await expect(
        approveGiftCancellation({ requestId: "request", actorUserId: "staff", reviewedAmountPence })
      ).rejects.toThrow("INVALID_REVIEWED_REFUND");
      expect(db.giftCancellationRequest.update).not.toHaveBeenCalled();
    }
  );
  it("requires a review even for a direct admin cancellation", async () => {
    const { refundUnredeemedRetreatGift } = await import("@/lib/gifts/service");
    db.giftPurchase.findFirst.mockResolvedValue({
      status: "purchased",
      code: retreatGiftCode(publishedStirlingTerms),
      retreatDate: { externalDateId: stirlingDateId },
      totalPaidPence: 91000,
      refundedAmountPence: 0,
      stripePaymentIntentId: "mock",
      cancellationRequests: [],
    });
    await expect(
      refundUnredeemedRetreatGift({
        giftPurchaseId: "gift",
        retreatDateId: "date",
        actorUserId: "staff",
      })
    ).rejects.toThrow("INVALID_REVIEWED_REFUND");
    expect(db.giftPurchase.update).not.toHaveBeenCalled();
  });
});

describe("balance payment agreements", () => {
  const booking = {
    id: "booking-1",
    balancePaymentUrlToken: "balance-token",
    balanceAmountPence: 67500,
    paymentStatus: "deposit_paid",
    bookingStatus: "balance_due",
    purchaserEmail: "test@example.com",
    currency: "GBP",
    retreatDate: date,
    acceptedTermsVersion: null as string | null,
    complianceSnapshotJson: null as object | null,
    guestAcceptanceEvents: [] as Array<{ type: string; version: string }>,
    instalments: [
      { id: "balance", sequence: 2, status: "pending", amountPence: 67500, label: "Balance" },
    ],
  };
  const terms = { type: "terms", version: "1" };
  const start = (changes: Partial<typeof booking>) => {
    db.retreatBooking.findUnique.mockResolvedValue({ ...booking, ...changes });
    return createRetreatBalanceCheckout({ bookingId: "booking-1", token: "balance-token" });
  };

  it.each([
    { acceptedTermsVersion: "1" },
    { guestAcceptanceEvents: [terms] },
    { complianceSnapshotJson: { acceptanceStates: [terms] } },
  ])("needs only the terms accepted at booking: %o", async (changes) => {
    await expect(start(changes)).resolves.toEqual({
      checkoutUrl: "https://checkout.stripe.test/1",
    });
    expect(stripeCreate.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(67500);
  });

  it.each([
    {},
    { guestAcceptanceEvents: [{ type: "health_waiver", version: "1" }] },
    { complianceSnapshotJson: { acceptanceStates: [{ type: "terms", version: "" }] } },
  ])("still refuses a booking with no record of the terms: %o", async (changes) => {
    await expect(start(changes)).rejects.toThrow("ORIGINAL_ACCEPTANCE_EVIDENCE_MISSING");
    expect(stripeCreate).not.toHaveBeenCalled();
  });
});
