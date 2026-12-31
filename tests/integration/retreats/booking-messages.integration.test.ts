import { randomUUID } from "node:crypto";
import { render } from "@react-email/render";
import type { RetreatEventKind } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const { auth, email, createSession } = vi.hoisted(() => ({
  auth: vi.fn(),
  email: vi.fn(),
  createSession: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: email,
  getNotificationInbox: () => "admin@example.test",
}));
vi.mock("@/lib/billing/stripe-client", () => ({
  getStripeClient: () => ({ checkout: { sessions: { create: createSession } } }),
}));
import { GET as calendar } from "@/app/api/retreats/bookings/[id]/calendar/route";
import {
  getGiftRedemptionState,
  processGiftPurchaseCheckoutCompleted,
  redeemGiftPurchase,
} from "@/lib/gifts/service";
import {
  createRetreatBalanceCheckout,
  getMyRetreatBookingDetail,
  getRetreatBalancePaymentStateByToken,
  processRetreatCheckoutCompleted,
} from "@/lib/retreats/service";

if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL || "").hostname))
  throw new Error("Booking message tests require local Postgres.");

const run = `messages-${randomUUID()}`;
const address = (name: string) => `${name}-${run}@example.test`;
const person = (name: string) =>
  db.user.create({
    data: { email: address(`${name}-${randomUUID()}`), firstName: name, emailVerified: new Date() },
  });
async function event(
  eventKind: RetreatEventKind,
  // 10:00 in London, during winter time.
  dates = { startsAt: new Date("2098-02-14T10:00Z"), endsAt: new Date("2098-02-14T11:30Z") }
) {
  const id = `${run}-${randomUUID()}`;
  const online = eventKind === "online_workshop";
  const date = await db.retreatDate.create({
    data: {
      externalDateId: id,
      retreatSlug: id,
      retreatTitleSnapshot: "Test event",
      retreatLocationSnapshot: online ? "Online" : "Meadow House, Powys",
      retreatType: online ? "online" : "in_person",
      eventKind,
      ...dates,
      capacity: 5,
      pricePence: 40000,
      depositAmountPence: 10000,
      status: "open",
      roomOptions: {
        create: {
          externalRoomOptionId: id,
          label: "Standard",
          roomType: "private",
          capacity: 5,
          availableSpots: 5,
          pricePence: 40000,
        },
      },
    },
    include: { roomOptions: true },
  });
  if (eventKind === "residential_retreat")
    await db.retreatRoomUnit.create({
      data: {
        retreatDateId: date.id,
        roomOptionId: date.roomOptions[0].id,
        label: "Room 1",
        capacityUnits: 1,
      },
    });
  return date;
}
type Event = Awaited<ReturnType<typeof event>>;
const book = (date: Event, data: Record<string, unknown> = {}) =>
  db.retreatBooking.create({
    data: {
      retreatDateId: date.id,
      roomOptionId: date.roomOptions[0].id,
      purchaserFirstName: "Sam",
      purchaserLastName: "Lee",
      purchaserEmail: address("buyer"),
      attendeeFirstName: "Sam",
      attendeeLastName: "Lee",
      attendeeEmail: address("buyer"),
      phone: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      totalPricePence: 40000,
      depositAmountPence: 10000,
      balanceAmountPence: 30000,
      depositPaidPence: 10000,
      bookingStatus: "balance_due",
      paymentStatus: "deposit_paid",
      balancePaymentUrlToken: randomUUID(),
      acceptedTermsVersion: "1",
      ...data,
    },
  });
const gift = (date: Event, data: Record<string, unknown> = {}) =>
  db.giftPurchase.create({
    data: {
      type: "retreat",
      deliveryTarget: "recipient",
      code: randomUUID(),
      productSlug: run,
      productTitleSnapshot: "Test event",
      purchaserFirstName: "Gia",
      purchaserLastName: "Buyer",
      purchaserEmail: address("gift-buyer"),
      recipientFirstName: "Robin",
      recipientLastName: "Lee",
      recipientEmail: address("recipient"),
      retreatDateId: date.id,
      retreatRoomOptionId: date.roomOptions[0].id,
      totalPaidPence: 3500,
      currency: "GBP",
      ...data,
    },
  });
const sent = (template: string) =>
  email.mock.calls.map(([message]) => message).filter((item) => item.templateKey === template);

describe("booking messages and links", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createSession.mockImplementation(async (input) => ({
      ...input,
      id: `cs_${randomUUID()}`,
      url: "https://example.test/pay",
    }));
  });
  afterAll(async () => {
    const dates = { retreatDate: { externalDateId: { startsWith: run } } };
    await db.giftPurchase.deleteMany({ where: { productSlug: run } });
    await db.retreatBooking.deleteMany({ where: dates });
    await db.retreatDate.deleteMany({ where: dates.retreatDate });
    await db.user.deleteMany({ where: { email: { contains: run } } });
  });

  it.each<[RetreatEventKind, string, string, RegExp]>([
    ["online_workshop", "workshop", "10:00-11:30 14th February 2098 (UK time)", /\/setup$/],
    ["in_person_workshop", "workshop", "10:00-11:30 14th February 2098", /retreats\/[^/]+$/],
    ["day_retreat", "retreat", "10:00-11:30 14th February 2098", /retreats\/[^/]+$/],
    ["residential_retreat", "retreat", "10:00-11:30 14th February 2098", /retreats\/[^/]+$/],
  ])("confirms a %s in its own words, with the time", async (kind, noun, when, path) => {
    const booking = await book(await event(kind), {
      bookingStatus: "pending",
      paymentStatus: "unpaid",
      depositPaidPence: 0,
      depositAmountPence: 40000,
      balanceAmountPence: 0,
      stripeDepositSessionId: `cs_${randomUUID()}`,
      instalments: {
        create: {
          sequence: 1,
          kind: "full_payment",
          label: "Full payment",
          amountPence: 40000,
          dueAt: new Date(),
        },
      },
    });
    await processRetreatCheckoutCompleted({
      id: booking.stripeDepositSessionId,
      payment_status: "paid",
      amount_total: 40000,
      currency: "gbp",
      payment_intent: `pi_${randomUUID()}`,
      metadata: { kind: "retreat_instalment", bookingId: booking.id, instalmentSequence: "1" },
    } as never);
    const [message] = sent("retreat-deposit-confirmation");
    const html = (await render(message.react)).replace(/<!-- -->/g, "");
    expect(html).toContain(`Your ${noun} place is secured.`);
    expect(html).toContain(when);
    expect(message.textBody).toContain(when);
    expect(html).not.toContain(noun === "workshop" ? "retreat place" : "workshop place");
    // The link goes to the booking, because the public page closes with the event.
    const link = new URL(message.textBody.match(/: (http\S+)$/)[1]);
    expect(link.pathname).toBe("/login");
    expect(link.searchParams.get("redirect")).toMatch(path);
    expect(link.searchParams.get("redirect")).toContain(booking.id);
  });

  it.each([
    ["recipient", 1],
    ["buyer", 0],
  ])("confirms a gift sent to the %s", async (deliveryTarget, confirmations) => {
    const date = await event("online_workshop");
    const purchase = await gift(date, {
      status: "pending_payment",
      deliveryTarget,
      stripeCheckoutSessionId: `cs_${randomUUID()}`,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const session = {
      id: purchase.stripeCheckoutSessionId,
      payment_status: "paid",
      amount_total: 3500,
      currency: "gbp",
      payment_intent: `pi_${randomUUID()}`,
      metadata: { kind: "retreat_gift", giftPurchaseId: purchase.id },
    } as never;
    await processGiftPurchaseCheckoutCompleted(session);
    await processGiftPurchaseCheckoutCompleted(session);
    expect(sent("gift-delivery")).toHaveLength(1);
    const messages = sent("gift-purchase-confirmation");
    expect(messages).toHaveLength(confirmations);
    if (!confirmations) return;
    expect(messages[0].to).toBe(purchase.purchaserEmail);
    expect(messages[0].textBody).toContain(purchase.recipientEmail);
    expect(messages[0].textBody).toContain("£35.00");
    // Only the recipient should hold the link that claims the place.
    expect(messages[0].textBody).not.toContain(purchase.code);
  });

  it("stops a gift being redeemed once the event has finished", async () => {
    const user = await person("Robin");
    const past = await event("online_workshop", {
      startsAt: new Date(Date.now() - 7_200_000),
      endsAt: new Date(Date.now() - 3_600_000),
    });
    const late = await gift(past, { status: "purchased", recipientEmail: user.email });
    expect(await getGiftRedemptionState(late.code)).toEqual({ state: "event_ended", gift: null });
    await expect(redeemGiftPurchase({ code: late.code, userId: user.id })).rejects.toThrow(
      "EVENT_ENDED"
    );
    const used = await gift(past, { status: "redeemed" });
    expect((await getGiftRedemptionState(used.code)).state).toBe("redeemed");
  });

  it.each([
    ["balance_due", "open", 30000],
    ["pending", "open", 0],
    ["cancelled", "open", 0],
    ["balance_due", "cancelled", 0],
  ])("shows what a %s booking owes when the event is %s", async (bookingStatus, status, owed) => {
    const buyer = await person("Sam");
    const date = await event("residential_retreat");
    const booking = await book(date, { purchaserUserId: buyer.id, bookingStatus });
    await db.retreatDate.update({ where: { id: date.id }, data: { status: status as "open" } });
    expect(await getMyRetreatBookingDetail(buyer.id, booking.id)).toMatchObject({
      balanceAmountPence: owed,
      canPayBalance: owed > 0,
      eventPageAvailable: status === "open",
    });
    expect(
      await getRetreatBalancePaymentStateByToken(booking.balancePaymentUrlToken!)
    ).toMatchObject({ balanceAmountPence: owed, cancelled: owed === 0 });
    if (!owed)
      await expect(
        createRetreatBalanceCheckout({ bookingId: booking.id, userId: buyer.id })
      ).rejects.toThrow(status === "cancelled" ? "RETREAT_CANCELLED" : "BALANCE_NOT_DUE");
  });

  it("returns a balance payment to the page it started from", async () => {
    const booking = await book(await event("residential_retreat"));
    const token = booking.balancePaymentUrlToken!;
    const other = await person("Other");
    // Signed in to an account that cannot open the booking.
    await createRetreatBalanceCheckout({ bookingId: booking.id, userId: other.id, token });
    expect(createSession.mock.lastCall![0].success_url).toContain(`/retreats/balance/${token}`);
    expect(createSession.mock.lastCall![0].cancel_url).toContain(`/retreats/balance/${token}`);
    await expect(
      createRetreatBalanceCheckout({ bookingId: booking.id, userId: other.id, token: "wrong" })
    ).rejects.toThrow("FORBIDDEN");
  });

  describe("calendar link", () => {
    const open = async (bookingId: string, userId?: string) => {
      auth.mockResolvedValue(userId ? { user: { id: userId } } : null);
      return calendar(
        new Request(`https://site.test/api/retreats/bookings/${bookingId}/calendar`),
        {
          params: Promise.resolve({ id: bookingId }),
        }
      );
    };
    const destination = (response: Response) => {
      const url = new URL(response.headers.get("location")!);
      return url.pathname + url.search;
    };

    it("asks someone signed out to sign in, then returns them to the workshop", async () => {
      const booking = await book(await event("online_workshop"));
      const response = await open(booking.id);
      expect(response.status).toBe(307);
      expect(destination(response)).toBe(
        `/login?redirect=${encodeURIComponent(`/dashboard/retreats/${booking.id}/live`)}`
      );
    });

    it("works for both people in a pair and no one else", async () => {
      const [buyer, guest, stranger] = await Promise.all(["Sam", "Robin", "Kit"].map(person));
      const date = await event("online_workshop");
      const attendee = (user: { id: string; email: string }, status: "claimed" | "cancelled") => ({
        userId: user.id,
        email: user.email,
        firstName: "A",
        lastName: "B",
        displayName: "A B",
        status,
      });
      const booking = await book(date, {
        attendeeUserId: buyer.id,
        bookingStatus: "paid_in_full",
        attendees: { create: [attendee(guest, "claimed"), attendee(stranger, "cancelled")] },
      });
      const files = await Promise.all(
        [buyer, guest].map(async (user) => (await open(booking.id, user.id)).text())
      );
      for (const file of files) {
        expect(file).toContain(`UID:event-${date.id}`);
        expect(file).toContain("DTSTART:20980214T100000Z");
        expect(file).toContain("LOCATION:Online\\, in My Studio");
      }
      const refused = await open(booking.id, stranger.id);
      expect(refused.status).toBe(307);
      expect(await refused.text()).not.toContain("VCALENDAR");
    });

    it("gives the venue for an in-person event, and no file once it is off", async () => {
      const buyer = await person("Sam");
      const date = await event("residential_retreat");
      const booking = await book(date, { attendeeUserId: buyer.id });
      expect(await (await open(booking.id, buyer.id)).text()).toContain(
        "LOCATION:Meadow House\\, Powys"
      );
      await db.retreatDate.update({ where: { id: date.id }, data: { status: "cancelled" } });
      expect(destination(await open(booking.id, buyer.id))).toBe(
        `/dashboard/retreats/${booking.id}`
      );
    });
  });
});
