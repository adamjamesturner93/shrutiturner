import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

type Session = { id: string; status: string; expires_at: number; amount: number } & Pick<
  Stripe.Checkout.Session,
  "metadata"
>;
const stripe = vi.hoisted(() => ({
  sessions: new Map<string, unknown>(),
  create: vi.fn(),
  retrieve: vi.fn(),
  expire: vi.fn(),
  refund: vi.fn(),
}));
const email = vi.hoisted(() => vi.fn());
vi.mock("@/lib/billing/stripe-client", () => ({
  getStripeClient: () => ({
    checkout: {
      sessions: { create: stripe.create, retrieve: stripe.retrieve, expire: stripe.expire },
    },
    refunds: { create: stripe.refund },
  }),
}));
vi.mock("@/lib/legal/policy-service", () => ({
  getCurrentPolicyVersions: async (types: string[]) =>
    types.map(() => ({ version: "test-current" })),
}));
vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: email,
  getNotificationInbox: () => "admin@example.test",
}));
import {
  createRetreatBalanceCheckout,
  createRetreatCheckout,
  processRetreatCheckoutCompleted,
} from "@/lib/retreats/service";
import { processGiftPurchaseCheckoutCompleted } from "@/lib/gifts/service";

if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL || "").hostname))
  throw new Error("Payment integration tests require local Postgres.");

const slug = `late-payment-${randomUUID()}`;
const book = (purchaseMode: "self" | "gift" = "self", paymentOption = "pay_in_full") =>
  createRetreatCheckout({
    retreatSlug: slug,
    retreatDateId: slug,
    roomOptionId: slug,
    guestCount: 1,
    purchaseMode,
    paymentOption: paymentOption as "pay_in_full" | "deposit",
    purchaserFirstName: "Late",
    purchaserLastName: "Payer",
    purchaserEmail: `${randomUUID()}@example.test`,
    acceptedTermsVersion: "test-current",
    ...(purchaseMode === "gift"
      ? {
          recipientFirstName: "Robin",
          recipientLastName: "Gift",
          recipientEmail: `${randomUUID()}@example.test`,
        }
      : {}),
  });
const lastSession = () => [...stripe.sessions.values()].at(-1) as Session;
const paid = (session: Session, paymentIntent = `pi_${session.id}`) =>
  ({
    id: session.id,
    metadata: session.metadata,
    payment_status: "paid",
    payment_intent: paymentIntent,
    amount_total: session.amount,
    currency: "gbp",
  }) as unknown as Stripe.Checkout.Session;
const booking = (id: string) =>
  db.retreatBooking.findUniqueOrThrow({
    where: { id },
    include: { instalments: { orderBy: { sequence: "asc" } } },
  });
const endBookingHold = (id: string) =>
  db.retreatBooking.update({
    where: { id },
    data: { createdAt: new Date(Date.now() - 36 * 60_000) },
  });
const emails = (template: string) =>
  email.mock.calls.filter(([message]) => message.templateKey === template);

describe("payments and the hold on a place", () => {
  beforeAll(async () => {
    const date = await db.retreatDate.create({
      data: {
        externalDateId: slug,
        retreatSlug: slug,
        retreatTitleSnapshot: "Test weekend",
        retreatLocationSnapshot: "Test",
        startsAt: new Date("2099-06-11"),
        endsAt: new Date("2099-06-13"),
        capacity: 1,
        pricePence: 40000,
        depositAmountPence: 10000,
        status: "open",
        eventKind: "residential_retreat",
        requiresOfferingClearance: false,
        depositRules: {
          create: {
            depositType: "percentage",
            depositPercentageBasisPoints: 2500,
            balanceDueDaysBeforeStart: 56,
          },
        },
      },
    });
    const room = await db.retreatRoomOption.create({
      data: {
        externalRoomOptionId: slug,
        retreatDateId: date.id,
        label: "Room",
        roomType: "private",
        bookingUnit: "whole_room",
        inventoryUnitsPerBooking: 1,
        capacity: 1,
        availableSpots: 1,
        pricePence: 40000,
        allowedGuestCountsJson: [1],
        ratePlans: { create: [{ guestCount: 1, totalPricePence: 40000 }] },
      },
    });
    await db.retreatRoomUnit.create({
      data: { retreatDateId: date.id, roomOptionId: room.id, label: "Room 1", capacityUnits: 1 },
    });
  });
  const clear = async () => {
    await db.giftPurchase.deleteMany({ where: { productSlug: slug } });
    await db.retreatBooking.deleteMany({ where: { retreatDate: { retreatSlug: slug } } });
  };
  beforeEach(async () => {
    await clear();
    vi.clearAllMocks();
    stripe.sessions.clear();
    stripe.create.mockImplementation(async (input: Stripe.Checkout.SessionCreateParams) => {
      const session = {
        id: `cs_${randomUUID()}`,
        url: "https://example.test/checkout",
        status: "open",
        metadata: input.metadata,
        expires_at: input.expires_at,
        amount: input.line_items!.reduce(
          (sum, line) => sum + line.price_data!.unit_amount! * line.quantity!,
          0
        ),
      };
      stripe.sessions.set(session.id, session);
      return session;
    });
    stripe.retrieve.mockImplementation(async (id: string) => stripe.sessions.get(id));
    stripe.expire.mockImplementation(async (id: string) => {
      (stripe.sessions.get(id) as Session).status = "expired";
    });
    stripe.refund.mockImplementation(async () => ({ id: `re_${randomUUID()}` }));
  });
  afterAll(async () => {
    await clear();
    await db.retreatDate.deleteMany({ where: { retreatSlug: slug } });
  });

  it.each(["self", "gift"] as const)(
    "closes the %s payment page before the place is released",
    async (mode) => {
      const before = Date.now();
      await book(mode);
      const closes = lastSession().expires_at * 1000;
      expect(closes).toBeGreaterThan(before + 30 * 60_000);
      expect(closes).toBeLessThanOrEqual(Date.now() + 31 * 60_000);
      await expect(book()).rejects.toThrow("ROOM_OPTION_UNAVAILABLE");
    }
  );

  it("refunds a late payment once when the place was sold to someone else", async () => {
    const first = (await book()).bookingId!;
    const late = paid(lastSession());
    await endBookingHold(first);
    const second = (await book()).bookingId!;
    await processRetreatCheckoutCompleted(paid(lastSession()));

    await processRetreatCheckoutCompleted(late);
    await processRetreatCheckoutCompleted(late);
    expect(stripe.refund).toHaveBeenCalledTimes(1);
    expect(stripe.refund).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: late.payment_intent }),
      { idempotencyKey: `retreat-unapplied-${late.payment_intent}` }
    );
    expect(await booking(first)).toMatchObject({
      bookingStatus: "cancelled",
      paymentStatus: "refunded",
      depositPaidPence: 0,
    });
    expect((await booking(second)).paymentStatus).toBe("paid_in_full");
    expect(emails("retreat-payment-returned")).toHaveLength(1);
    expect(emails("retreat-payment-returned-admin")).toHaveLength(1);
  });

  it("tries a failed refund again when Stripe repeats the notice", async () => {
    const first = (await book()).bookingId!;
    const late = paid(lastSession());
    await endBookingHold(first);
    await book();
    stripe.refund.mockRejectedValueOnce(new Error("Stripe is unavailable"));
    await expect(processRetreatCheckoutCompleted(late)).rejects.toThrow("Stripe is unavailable");
    expect((await booking(first)).paymentStatus).toBe("unpaid");
    expect(emails("retreat-payment-returned")).toHaveLength(0);
    await processRetreatCheckoutCompleted(late);
    expect((await booking(first)).paymentStatus).toBe("refunded");
    expect(emails("retreat-payment-returned")).toHaveLength(1);
  });

  it("keeps the booking when payment was on time but its notice was late", async () => {
    const id = (await book()).bookingId!;
    const session = paid(lastSession());
    await endBookingHold(id);
    await processRetreatCheckoutCompleted(session);
    await processRetreatCheckoutCompleted(session);
    expect(await booking(id)).toMatchObject({
      paymentStatus: "paid_in_full",
      balanceAmountPence: 0,
    });
    expect(stripe.refund).not.toHaveBeenCalled();
    expect(emails("retreat-deposit-confirmation")).toHaveLength(1);
  });

  it("gives the last place to only one of two late payments arriving together", async () => {
    const ids: string[] = [];
    const sessions: Stripe.Checkout.Session[] = [];
    for (let count = 0; count < 2; count++) {
      ids.push((await book()).bookingId!);
      sessions.push(paid(lastSession()));
      await endBookingHold(ids[count]);
    }
    await Promise.all(sessions.map((session) => processRetreatCheckoutCompleted(session)));
    const results = await Promise.all(ids.map(booking));
    expect(results.map((item) => item.paymentStatus).sort()).toEqual(["paid_in_full", "refunded"]);
    expect(stripe.refund).toHaveBeenCalledTimes(1);
  });

  it("closes the earlier balance page, and returns a second balance payment", async () => {
    const id = (await book("self", "deposit")).bookingId!;
    expect(lastSession().amount).toBe(10000);
    await processRetreatCheckoutCompleted(paid(lastSession()));
    const { balancePaymentUrlToken: token } = await booking(id);
    const balance = () => createRetreatBalanceCheckout({ bookingId: id, token: token! });
    await balance();
    const firstTab = lastSession();
    await balance();
    const secondTab = lastSession();
    expect(stripe.expire).toHaveBeenCalledWith(firstTab.id);
    expect(secondTab.amount).toBe(30000);

    secondTab.status = "complete";
    await expect(balance()).rejects.toThrow("BALANCE_PAYMENT_PROCESSING");
    await processRetreatCheckoutCompleted(paid(secondTab));
    const settled = await booking(id);
    expect(settled).toMatchObject({ paymentStatus: "paid_in_full", balancePaidPence: 30000 });

    await processRetreatCheckoutCompleted(paid(firstTab));
    expect(stripe.refund).toHaveBeenCalledTimes(1);
    expect(stripe.refund.mock.calls[0][0].payment_intent).toBe(`pi_${firstTab.id}`);
    expect(await booking(id)).toMatchObject({
      paymentStatus: "paid_in_full",
      bookingStatus: settled.bookingStatus,
      depositPaidPence: 10000,
      balancePaidPence: 30000,
    });
    await processRetreatCheckoutCompleted(paid(secondTab));
    expect(stripe.refund).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("settles a late gift payment (place resold: %s)", async (resold) => {
    await book("gift");
    const late = paid(lastSession());
    const { id } = await db.giftPurchase.findFirstOrThrow({ where: { productSlug: slug } });
    await db.giftPurchase.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1) } });
    if (resold) await book();
    await processGiftPurchaseCheckoutCompleted(late);
    await processGiftPurchaseCheckoutCompleted(late);
    const gift = await db.giftPurchase.findUniqueOrThrow({ where: { id } });
    expect(gift.status).toBe(resold ? "refunded" : "purchased");
    expect(gift.refundedAmountPence).toBe(resold ? 40000 : 0);
    expect(stripe.refund).toHaveBeenCalledTimes(resold ? 1 : 0);
    expect(emails("retreat-payment-returned")).toHaveLength(resold ? 1 : 0);
  });
});
