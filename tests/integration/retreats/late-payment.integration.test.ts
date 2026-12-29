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
  refunds: vi.fn(),
}));
const email = vi.hoisted(() => vi.fn());
vi.mock("@/lib/billing/stripe-client", () => ({
  getStripeClient: () => ({
    checkout: {
      sessions: { create: stripe.create, retrieve: stripe.retrieve, expire: stripe.expire },
    },
    refunds: { create: stripe.refund, list: stripe.refunds },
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
  processRetreatCheckoutFailed,
  processRetreatRefundUpdated,
} from "@/lib/retreats/service";
import {
  processGiftPurchaseCheckoutCompleted,
  processGiftPurchaseCheckoutFailed,
} from "@/lib/gifts/service";
import { getRetreatCheckoutSuccessState } from "@/lib/retreats/checkout-success";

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
const unpaid = (session: Session) =>
  ({ ...paid(session), payment_status: "unpaid" }) as Stripe.Checkout.Session;
const gift = () => db.giftPurchase.findFirstOrThrow({ where: { productSlug: slug } });
const endGiftHold = async () =>
  db.giftPurchase.update({
    where: { id: (await gift()).id },
    data: { expiresAt: new Date(Date.now() - 1) },
  });
/** Holds the first two reads until both have happened, so two notices both see "pending". */
function overlapReads(model: "retreatBooking" | "giftPurchase") {
  const delegate = db[model] as unknown as { findUnique: (args: unknown) => Promise<unknown> };
  const read = delegate.findUnique.bind(delegate);
  let waiting = 0;
  let release = () => {};
  const both = new Promise<void>((resolve) => (release = resolve));
  return vi.spyOn(delegate, "findUnique").mockImplementation(async (args) => {
    const row = await read(args);
    if (++waiting === 2) release();
    if (waiting <= 2) await both;
    return row;
  });
}
/** What the page shown after paying says, given what Stripe now reports. */
const successPage = (session: Session) => {
  stripe.sessions.set(session.id, {
    ...session,
    ...paid(session),
    status: "complete",
  });
  return getRetreatCheckoutSuccessState(session.id);
};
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
    stripe.refund.mockImplementation(async ({ metadata }: Stripe.RefundCreateParams) => ({
      id: `re_${randomUUID()}`,
      status: "succeeded",
      metadata,
    }));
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

  it("confirms once when two notices of one late payment overlap", async () => {
    const id = (await book()).bookingId!;
    const session = paid(lastSession());
    await endBookingHold(id);
    const reads = overlapReads("retreatBooking");
    await Promise.all([1, 2].map(() => processRetreatCheckoutCompleted(session)));
    reads.mockRestore();
    expect(await booking(id)).toMatchObject({
      bookingStatus: "paid_in_full",
      paymentStatus: "paid_in_full",
      depositPaidPence: 10000,
      balancePaidPence: 30000,
    });
    expect(emails("retreat-deposit-confirmation")).toHaveLength(1);
    expect(stripe.refund).not.toHaveBeenCalled();
  });

  it("keeps a gift when two notices of one late payment overlap", async () => {
    await book("gift");
    const session = paid(lastSession());
    await endGiftHold();
    const reads = overlapReads("giftPurchase");
    await Promise.all([1, 2].map(() => processGiftPurchaseCheckoutCompleted(session)));
    reads.mockRestore();
    expect(await gift()).toMatchObject({ status: "purchased", refundedAmountPence: 0 });
    expect(emails("retreat-gift-admin")).toHaveLength(1);
    expect(stripe.refund).not.toHaveBeenCalled();
  });

  it("returns one late payment once when its notices overlap", async () => {
    const id = (await book()).bookingId!;
    const late = paid(lastSession());
    await endBookingHold(id);
    await book();
    const reads = overlapReads("retreatBooking");
    await Promise.all([1, 2].map(() => processRetreatCheckoutCompleted(late)));
    reads.mockRestore();
    // Any second request carries the same key, so Stripe answers with the same refund.
    expect(
      new Set(stripe.refund.mock.calls.map(([, options]) => options.idempotencyKey)).size
    ).toBe(1);
    expect(await db.retreatRefund.count({ where: { bookingId: id } })).toBe(1);
    expect(emails("retreat-payment-returned")).toHaveLength(1);
  });

  it.each(["self", "gift"] as const)(
    "waits for a %s payment that is still processing, then confirms it",
    async (mode) => {
      const id = (await book(mode)).bookingId!;
      const session = lastSession();
      const complete = (value: Stripe.Checkout.Session) =>
        mode === "gift"
          ? processGiftPurchaseCheckoutCompleted(value)
          : processRetreatCheckoutCompleted(value);
      const status = async () =>
        mode === "gift" ? (await gift()).status : (await booking(id)).paymentStatus;
      expect(await complete(unpaid(session))).toBe(true);
      expect(await status()).toBe(mode === "gift" ? "pending_payment" : "unpaid");
      expect(email).not.toHaveBeenCalled();
      await complete(paid(session));
      expect(await status()).toBe(mode === "gift" ? "purchased" : "paid_in_full");
    }
  );

  it.each(["self", "gift"] as const)(
    "releases the place once when a processing %s payment fails",
    async (mode) => {
      const id = (await book(mode)).bookingId!;
      const session = unpaid(lastSession());
      const [complete, fail] =
        mode === "gift"
          ? [processGiftPurchaseCheckoutCompleted, processGiftPurchaseCheckoutFailed]
          : [processRetreatCheckoutCompleted, processRetreatCheckoutFailed];
      await complete(session);
      await fail(session);
      await fail(session);
      if (mode === "gift") expect((await gift()).status).toBe("cancelled");
      else
        expect(await booking(id)).toMatchObject({
          bookingStatus: "cancelled",
          paymentStatus: "failed",
        });
      expect(emails("retreat-payment-failed")).toHaveLength(1);
      expect(email).toHaveBeenCalledTimes(1);
      expect(stripe.refund).not.toHaveBeenCalled();
      await expect(book()).resolves.toMatchObject({ bookingId: expect.any(String) });
    }
  );

  it("lets a balance be paid again after its payment fails", async () => {
    const id = (await book("self", "deposit")).bookingId!;
    await processRetreatCheckoutCompleted(paid(lastSession()));
    const { balancePaymentUrlToken: token } = await booking(id);
    const balance = () => createRetreatBalanceCheckout({ bookingId: id, token: token! });
    await balance();
    const session = lastSession();
    session.status = "complete";
    await expect(balance()).rejects.toThrow("BALANCE_PAYMENT_PROCESSING");
    await processRetreatCheckoutFailed(unpaid(session));
    await balance();
    expect(await booking(id)).toMatchObject({ paymentStatus: "deposit_paid" });
    expect(emails("retreat-payment-failed")).toHaveLength(1);
  });

  describe.each(["self", "gift", "duplicate"] as const)("a refund for a %s payment", (mode) => {
    /** Leaves a refund that Stripe has accepted but not completed. */
    async function startRefund() {
      stripe.refund.mockImplementation(async ({ metadata }: Stripe.RefundCreateParams) => ({
        id: "re_slow",
        status: "pending",
        metadata,
      }));
      if (mode === "duplicate") {
        const id = (await book("self", "deposit")).bookingId!;
        await processRetreatCheckoutCompleted(paid(lastSession()));
        const { balancePaymentUrlToken: token } = await booking(id);
        await createRetreatBalanceCheckout({ bookingId: id, token: token! });
        const session = lastSession();
        await processRetreatCheckoutCompleted(paid(session));
        await processRetreatCheckoutCompleted(paid(session, "pi_second_tab"));
        return id;
      }
      const id = (await book(mode)).bookingId!;
      const late = paid(lastSession());
      if (mode === "gift") await endGiftHold();
      else await endBookingHold(id);
      await book();
      for (let count = 0; count < 2; count++)
        await (mode === "gift"
          ? processGiftPurchaseCheckoutCompleted(late)
          : processRetreatCheckoutCompleted(late));
      return id;
    }
    const news = (status: string) =>
      processRetreatRefundUpdated({
        ...stripe.refund.mock.calls[0][0],
        id: "re_slow",
        status,
        failure_reason: status === "failed" ? "expired_or_canceled_card" : undefined,
      } as unknown as Stripe.Refund);
    const isRefunded = async (id: string) =>
      mode === "gift"
        ? (await gift()).status === "refunded"
        : (await db.retreatRefund.findFirstOrThrow({ where: { bookingId: id } })).status ===
          "succeeded";
    const subjects = () => emails("retreat-payment-returned").map(([message]) => message.subject);

    it("is confirmed only when Stripe has completed it", async () => {
      const id = await startRefund();
      expect(stripe.refund).toHaveBeenCalledTimes(1);
      expect(await isRefunded(id)).toBe(false);
      expect(subjects()).toEqual(["Test weekend: we’re refunding your payment"]);
      expect(emails("retreat-payment-returned")[0][0].textBody).not.toContain("We’ve refunded");
      await news("pending");
      await news("succeeded");
      await news("succeeded");
      await news("pending");
      expect(await isRefunded(id)).toBe(true);
      expect(subjects()).toEqual([
        "Test weekend: we’re refunding your payment",
        "Test weekend: your payment has been refunded",
      ]);
      if (mode === "duplicate")
        expect(await booking(id)).toMatchObject({
          bookingStatus: "paid_in_full",
          paymentStatus: "paid_in_full",
          balancePaidPence: 30000,
        });
    });

    it("is flagged once when it fails", async () => {
      const id = await startRefund();
      await news("failed");
      await news("failed");
      expect(await isRefunded(id)).toBe(false);
      expect(subjects()).toHaveLength(1);
      expect(emails("retreat-refund-failed-admin")).toHaveLength(1);
      expect(emails("retreat-refund-failed-admin")[0][0].textBody).toContain("re_slow");
      if (mode === "gift")
        expect(await gift()).toMatchObject({ status: "cancelled", refundedAmountPence: 0 });
    });
  });

  it("uses the progress of a refund already made by hand", async () => {
    const id = (await book()).bookingId!;
    const late = paid(lastSession());
    await endBookingHold(id);
    await book();
    stripe.refund.mockRejectedValue(
      Object.assign(new Error("Already refunded"), { code: "charge_already_refunded" })
    );
    stripe.refunds.mockResolvedValue({ data: [{ id: "re_by_hand", status: "pending" }] });
    await processRetreatCheckoutCompleted(late);
    expect((await booking(id)).paymentStatus).toBe("unpaid");
    expect(emails("retreat-payment-returned")[0][0].subject).toContain("we’re refunding");
  });

  it("does not promise a refund for a free ticket that arrives too late", async () => {
    const id = (await book()).bookingId!;
    await db.retreatBooking.update({ where: { id }, data: { totalPricePence: 0 } });
    const free = {
      ...paid(lastSession()),
      payment_status: "no_payment_required",
      payment_intent: null,
      amount_total: 0,
    } as Stripe.Checkout.Session;
    await endBookingHold(id);
    await book();
    await processRetreatCheckoutCompleted(free);
    await processRetreatCheckoutCompleted(free);
    expect(stripe.refund).not.toHaveBeenCalled();
    expect(emails("retreat-payment-returned")).toHaveLength(1);
    const { subject, textBody } = emails("retreat-payment-returned")[0][0];
    expect(subject).toBe("Test weekend: your booking isn’t confirmed");
    expect(textBody).toContain("there’s nothing to refund");
    expect(textBody).not.toMatch(/We’ve refunded|We’re refunding/);
  });

  it("refuses a paid ticket reported as needing no payment", async () => {
    await book();
    await expect(
      processRetreatCheckoutCompleted({
        ...paid(lastSession()),
        payment_status: "no_payment_required",
      } as Stripe.Checkout.Session)
    ).rejects.toThrow("RETREAT_PAYMENT_MISMATCH");
  });

  it.each(["self", "gift"] as const)(
    "counts a %s sale only once the place is secured",
    async (mode) => {
      const complete =
        mode === "gift" ? processGiftPurchaseCheckoutCompleted : processRetreatCheckoutCompleted;
      const id = (await book(mode)).bookingId!;
      const late = lastSession();
      if (mode === "gift") await endGiftHold();
      else await endBookingHold(id);
      // Refreshing before the notice arrives changes nothing.
      for (let count = 0; count < 2; count++)
        expect(await successPage(late)).toMatchObject({ checking: true, analyticsPurchase: null });
      const other = (await book()) && lastSession();
      await complete(paid(late));
      expect(await successPage(late)).toMatchObject({
        checking: false,
        returned: true,
        analyticsPurchase: null,
      });

      await processRetreatCheckoutCompleted(paid(other));
      const [first, again] = [await successPage(other), await successPage(other)];
      expect(first).toMatchObject({
        checking: false,
        returned: false,
        analyticsPurchase: { value: 400, payment_type: "full" },
      });
      expect(again.analyticsPurchase).toEqual(first.analyticsPurchase);
    }
  );
});
