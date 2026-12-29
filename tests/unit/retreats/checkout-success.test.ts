import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  retrieve: vi.fn(),
  booking: vi.fn(),
  gift: vi.fn(),
  refunds: vi.fn(),
}));
vi.mock("@/lib/billing/stripe-client", () => ({
  getStripeClient: () => ({ checkout: { sessions: { retrieve: mocks.retrieve } } }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    retreatBooking: { findUnique: mocks.booking },
    giftPurchase: { findUnique: mocks.gift },
    retreatRefund: { findMany: mocks.refunds },
  },
}));
import { getRetreatCheckoutSuccessState } from "@/lib/retreats/checkout-success";
const date = {
  retreatTitleSnapshot: "Weekend",
  retreatType: "in_person",
  startsAt: new Date("2027-06-11"),
  endsAt: new Date("2027-06-13"),
  timezone: "Europe/London",
};
beforeEach(() => {
  mocks.refunds.mockResolvedValue([]);
  mocks.retrieve.mockResolvedValue({
    id: "cs_test",
    status: "complete",
    payment_status: "paid",
    payment_intent: "pi_test",
    amount_total: 22500,
    metadata: { kind: "retreat_instalment", bookingId: "booking" },
  });
  mocks.booking.mockResolvedValue({
    id: "booking",
    bookingStatus: "balance_due",
    retreatDate: date,
    stripeDepositSessionId: "cs_test",
    purchaserFirstName: "Test",
    purchaserEmail: "test@example.com",
    attendeeCount: 2,
    currency: "GBP",
    balanceAmountPence: 67500,
    balancePaidPence: 0,
    balanceDueAt: new Date("2027-04-16"),
    roomOptionLabelSnapshot: "Private room",
  });
});
it("summarises two-person deposits and the balance date without attendee health data", async () => {
  expect(await getRetreatCheckoutSuccessState("cs_test")).toMatchObject({
    guestCount: 2,
    paidNowPence: 22500,
    balancePence: 67500,
    balanceDueAt: "2027-04-16T00:00:00.000Z",
    outcome: "confirmed",
  });
});
it("does not describe an unpaid completed session as payment received", async () => {
  mocks.retrieve.mockResolvedValue({
    id: "cs_test",
    status: "complete",
    payment_status: "unpaid",
    metadata: { kind: "retreat_instalment", bookingId: "booking" },
  });
  mocks.booking.mockResolvedValue({ ...(await mocks.booking()), bookingStatus: "pending" });
  expect((await getRetreatCheckoutSuccessState("cs_test")).outcome).toBe("awaiting_payment");
});
it("recognises a completed free order", async () => {
  mocks.retrieve.mockResolvedValue({
    id: "cs_test",
    status: "complete",
    payment_status: "no_payment_required",
    amount_total: 0,
    metadata: { kind: "retreat_gift", giftPurchaseId: "gift" },
  });
  mocks.gift.mockResolvedValue({
    status: "purchased",
    purchasedAt: new Date("2027-01-10"),
    retreatDate: date,
    stripeCheckoutSessionId: "cs_test",
    retreatGuestCount: 1,
    currency: "GBP",
    totalPaidPence: 3500,
    deliveryTarget: "buyer",
  });
  expect(await getRetreatCheckoutSuccessState("cs_test")).toMatchObject({
    paidNowPence: 0,
    balancePence: 0,
    outcome: "confirmed",
    deliveryTarget: "buyer",
  });
});
it("rejects a checkout session that does not belong to the booking", async () => {
  mocks.booking.mockResolvedValue({ stripeDepositSessionId: "cs_other" });
  await expect(getRetreatCheckoutSuccessState("cs_test")).rejects.toThrow("INVALID_SESSION");
});

it("describes a pair's invitation separately from gift delivery", async () => {
  mocks.booking.mockResolvedValue({
    ...(await mocks.booking()),
    guestTwoFirstName: "Sam",
    paymentPlanSnapshotJson: { invitationDelivery: "buyer" },
    retreatDate: { ...date, eventKind: "online_workshop", retreatType: "online" },
  });
  const state = await getRetreatCheckoutSuccessState("cs_test");
  expect(state).toMatchObject({ invitationDelivery: "buyer", secondGuestName: "Sam" });
  expect(state).not.toHaveProperty("deliveryTarget");
});
it("records a discounted full payment as full at the amount paid", async () => {
  mocks.retrieve.mockResolvedValue({
    id: "cs_test",
    status: "complete",
    payment_status: "paid",
    currency: "gbp",
    amount_total: 4000,
    metadata: { kind: "retreat_instalment", bookingId: "booking", instalmentSequence: "1" },
  });
  mocks.booking.mockResolvedValue({
    ...(await mocks.booking()),
    totalPricePence: 5000,
    balanceAmountPence: 0,
    retreatDate: { ...date, retreatSlug: "connection", eventKind: "online_workshop" },
  });
  expect((await getRetreatCheckoutSuccessState("cs_test")).analyticsPurchase).toMatchObject({
    value: 40,
    currency: "GBP",
    payment_type: "full",
    event_id: "connection",
    event_type: "workshop",
  });
});
it("names the event on a gift purchase, without anyone's details", async () => {
  mocks.retrieve.mockResolvedValue({
    id: "cs_test",
    status: "complete",
    payment_status: "paid",
    currency: "gbp",
    amount_total: 55000,
    metadata: { kind: "retreat_gift", giftPurchaseId: "gift" },
  });
  mocks.gift.mockResolvedValue({
    status: "purchased",
    purchasedAt: new Date("2027-01-10"),
    retreatDate: {
      ...date,
      retreatSlug: "a-weekend-to-unwind-move-rest",
      eventKind: "residential_retreat",
    },
    stripeCheckoutSessionId: "cs_test",
    purchaserFirstName: "Private",
    purchaserEmail: "private@example.com",
    retreatGuestCount: 1,
    currency: "GBP",
    totalPaidPence: 55000,
    deliveryTarget: "buyer",
  });
  const { analyticsPurchase } = await getRetreatCheckoutSuccessState("cs_test");
  expect(analyticsPurchase).toMatchObject({
    value: 550,
    payment_type: "full",
    event_id: "a-weekend-to-unwind-move-rest",
    event_type: "retreat",
  });
  expect(JSON.stringify(analyticsPurchase)).not.toMatch(/private|cs_test/i);
});

const paid = { payment_status: "paid", payment_intent: "pi_test", amount_total: 22500 };
const free = { payment_status: "no_payment_required", payment_intent: null, amount_total: 0 };
const unpaid = { payment_status: "unpaid", payment_intent: "pi_test", amount_total: 22500 };
const returnedWith = (status: string) => [
  {
    id: "return",
    status,
    stripeRefundIdsJson: { paymentIntentId: "pi_test", reason: "unavailable" },
  },
];
const cancelled = { bookingStatus: "cancelled", paymentStatus: "unpaid" };

it.each([
  ["a payment still with the bank", unpaid, {}, [], "awaiting_payment", null],
  ["a payment being checked", paid, {}, [], "checking", null],
  ["a free order being checked", free, {}, [], "checking", null],
  [
    "a failed payment",
    unpaid,
    { ...cancelled, paymentStatus: "failed" },
    [],
    "payment_failed",
    null,
  ],
  ["a lapsed hold before the notice arrives", paid, cancelled, [], "checking", null],
  ["a free order that was too late", free, cancelled, [], "not_confirmed", "free"],
  [
    "a refund in progress",
    paid,
    cancelled,
    returnedWith("processing"),
    "not_confirmed",
    "processing",
  ],
  ["a completed refund", paid, cancelled, returnedWith("succeeded"), "not_confirmed", "refunded"],
  ["a failed refund", paid, cancelled, returnedWith("failed"), "not_confirmed", "failed"],
  [
    "a booking cancelled later",
    paid,
    { ...cancelled, depositPaidPence: 22500 },
    [],
    "not_confirmed",
    null,
  ],
])("describes %s and counts no purchase", async (_, session, row, refunds, outcome, refund) => {
  mocks.retrieve.mockResolvedValue({ ...(await mocks.retrieve()), ...session });
  mocks.booking.mockResolvedValue({
    ...(await mocks.booking()),
    bookingStatus: "pending",
    depositPaidPence: 0,
    balancePaidPence: 0,
    ...row,
  });
  mocks.refunds.mockResolvedValue(refunds);
  const state = await getRetreatCheckoutSuccessState("cs_test");
  expect(state).toMatchObject({ outcome, analyticsPurchase: null });
  expect(state.returned?.refund ?? null).toBe(refund);
});

it.each([
  ["awaiting payment", unpaid, { status: "pending_payment" }, "awaiting_payment", null],
  ["being checked", paid, { status: "expired" }, "checking", null],
  ["whose payment failed", unpaid, { status: "cancelled" }, "payment_failed", null],
  ["that was free and too late", free, { status: "cancelled" }, "not_confirmed", "free"],
  [
    "being refunded",
    paid,
    {
      status: "cancelled",
      stripePaymentIntentId: "pi_test",
      stripeRefundId: "re",
      refundedAmountPence: 1,
    },
    "not_confirmed",
    "processing",
  ],
  [
    "whose refund failed",
    paid,
    {
      status: "cancelled",
      stripePaymentIntentId: "pi_test",
      stripeRefundId: "re",
      refundedAmountPence: 0,
    },
    "not_confirmed",
    "failed",
  ],
])("describes a gift %s and counts no purchase", async (_, session, row, outcome, refund) => {
  mocks.retrieve.mockResolvedValue({
    ...(await mocks.retrieve()),
    ...session,
    metadata: { kind: "retreat_gift", giftPurchaseId: "gift" },
  });
  mocks.gift.mockResolvedValue({
    id: "gift",
    purchasedAt: null,
    stripeRefundId: null,
    stripePaymentIntentId: null,
    refundedAmountPence: 0,
    retreatDate: { ...date, status: "open" },
    stripeCheckoutSessionId: "cs_test",
    currency: "GBP",
    ...row,
  });
  const state = await getRetreatCheckoutSuccessState("cs_test");
  expect(state).toMatchObject({ outcome, analyticsPurchase: null });
  expect(state.returned?.refund ?? null).toBe(refund);
});
