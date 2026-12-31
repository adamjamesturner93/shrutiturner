import { randomUUID } from "node:crypto";
import type { RetreatEventKind } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const { email, resize, move } = vi.hoisted(() => ({
  email: vi.fn(),
  resize: vi.fn(),
  move: vi.fn(),
}));
vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: email,
  getNotificationInbox: () => "coach@example.test",
}));
vi.mock("@/lib/daily/service", async (original) => ({
  ...(await original<object>()),
  resizeSessionRoom: resize,
  updateSessionRoomTimes: move,
}));
vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));
import {
  getGiftRedemptionState,
  getMyRetreatGiftPurchases,
  resendMyRetreatGift,
} from "@/lib/gifts/service";
import { rescheduleEvent, updateEventSales } from "@/lib/retreats/event-management";
import { continueEventMessage } from "@/lib/retreats/event-messages";
import { getClosedRetreatBySlug } from "@/lib/retreats/service";
import { stirlingDateId } from "@/lib/retreats/stirling";

if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL || "").hostname))
  throw new Error("Event management tests require local Postgres.");

const run = `manage-${randomUUID()}`;
const address = (name: string) => `${name}-${run}@example.test`;
const START = new Date("2098-02-14T10:00:00Z");
const END = new Date("2098-02-14T12:00:00Z");
let coach: string;
let buyer: string;

async function event(eventKind: RetreatEventKind, data: Record<string, unknown> = {}) {
  const id = `${run}-${randomUUID()}`;
  const online = eventKind === "online_workshop";
  return db.retreatDate.create({
    data: {
      externalDateId: id,
      retreatSlug: id,
      retreatTitleSnapshot: "Test event",
      retreatLocationSnapshot: "Meadow House",
      retreatType: online ? "online" : "in_person",
      eventKind,
      startsAt: START,
      endsAt: END,
      capacity: 5,
      pricePence: 4000,
      depositAmountPence: 1000,
      status: "open",
      roomOptions: {
        create: {
          externalRoomOptionId: id,
          label: "Standard",
          roomType: "private",
          capacity: 5,
          availableSpots: 5,
          pricePence: 4000,
          ratePlans: { create: { guestCount: 1, totalPricePence: 4000, currency: "GBP" } },
        },
      },
      ...data,
    },
    include: { roomOptions: { include: { ratePlans: true } } },
  });
}
type Event = Awaited<ReturnType<typeof event>>;
const book = (date: Event, name: string, data: Record<string, unknown> = {}) =>
  db.retreatBooking.create({
    data: {
      retreatDateId: date.id,
      roomOptionId: date.roomOptions[0].id,
      purchaserFirstName: name,
      purchaserLastName: "Lee",
      purchaserEmail: address(name),
      attendeeFirstName: name,
      attendeeLastName: "Lee",
      attendeeEmail: address(name),
      phone: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      totalPricePence: 4000,
      depositAmountPence: 1000,
      balanceAmountPence: 3000,
      bookingStatus: "balance_due",
      paymentStatus: "deposit_paid",
      acceptedTermsVersion: "1",
      ...data,
    },
  });
const gift = (date: Event, data: Record<string, unknown> = {}) =>
  db.giftPurchase.create({
    data: {
      type: "retreat",
      status: "purchased",
      deliveryTarget: "recipient",
      code: randomUUID(),
      productSlug: run,
      productTitleSnapshot: "Test event",
      purchaserUserId: buyer,
      purchaserFirstName: "Gia",
      purchaserLastName: "Buyer",
      purchaserEmail: address("buyer"),
      recipientFirstName: "Robin",
      recipientLastName: "Lee",
      recipientEmail: address("wrong"),
      retreatDateId: date.id,
      totalPaidPence: 4000,
      currency: "GBP",
      ...data,
    },
  });
const sales = (date: Event, changes: unknown) =>
  updateEventSales({ retreatDateId: date.id, actorUserId: coach, changes });
const reschedule = (date: Event, startsAt: string, endsAt: string, extra: object = {}) =>
  rescheduleEvent({
    retreatDateId: date.id,
    actorUserId: coach,
    change: { startsAt, endsAt, expectedStartsAt: START.toISOString(), ...extra },
  });
const fresh = (date: Event) =>
  db.retreatDate.findUniqueOrThrow({
    where: { id: date.id },
    include: { roomOptions: { include: { ratePlans: true } } },
  });
const recipients = () => email.mock.calls.map(([message]) => message.to).sort();

describe("changing an open event", () => {
  beforeAll(async () => {
    coach = (await db.user.create({ data: { email: address("coach"), role: "admin" } })).id;
    buyer = (await db.user.create({ data: { email: address("buyer"), emailVerified: new Date() } }))
      .id;
  });
  beforeEach(() => {
    vi.resetAllMocks();
  });
  afterEach(async () => {
    const dates = { retreatSlug: { startsWith: run } };
    await db.giftPurchase.deleteMany({ where: { productSlug: run } });
    await db.retreatBooking.deleteMany({ where: { retreatDate: dates } });
    await db.retreatDate.deleteMany({ where: dates });
  });
  afterAll(async () => {
    await db.adminActionLog.deleteMany({ where: { actorUserId: coach } });
    await db.user.deleteMany({ where: { email: { contains: run } } });
  });

  it("changes places, prices and closing time for new bookings only", async () => {
    const date = await event("online_workshop", { dailyRoomName: "room" });
    const booking = await book(date, "asha");
    const [rate] = date.roomOptions[0].ratePlans;
    await sales(date, {
      capacity: 8,
      prices: [{ id: rate.id, pricePence: 5000 }],
      bookingClosesAt: "2098-02-13T18:00:00.000Z",
    });
    const saved = await fresh(date);
    expect(saved).toMatchObject({ capacity: 8, pricePence: 5000 });
    expect(saved.bookingClosesAt?.toISOString()).toBe("2098-02-13T18:00:00.000Z");
    expect(saved.roomOptions[0]).toMatchObject({ capacity: 8, pricePence: 5000 });
    expect(saved.roomOptions[0].ratePlans[0].totalPricePence).toBe(5000);
    expect(resize).toHaveBeenCalledWith("room", 12);
    expect(await db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      totalPricePence: 4000,
    });
  });

  it("refuses changes that would break bookings or offers", async () => {
    const date = await event("day_retreat");
    await book(date, "asha", { attendeeCount: 2 });
    const [rate] = date.roomOptions[0].ratePlans;
    await db.retreatRatePlan.update({
      where: { id: rate.id },
      data: { earlyBirdPricePence: 3000, earlyBirdEndsAt: new Date("2098-01-01") },
    });
    const price = (pricePence: number) => ({ prices: [{ id: rate.id, pricePence }] });
    await expect(sales(date, { capacity: 1 })).rejects.toThrow("CAPACITY_BELOW_BOOKINGS");
    await expect(sales(date, { capacity: 201 })).rejects.toThrow("CAPACITY_ABOVE_LIMIT");
    await expect(sales(date, price(3000))).rejects.toThrow("EARLY_BIRD_ABOVE_PRICE");
    await expect(sales(date, price(0))).rejects.toThrow("INVALID_PRICE");
    await expect(
      sales(date, { prices: [{ id: "another-event", pricePence: 5000 }] })
    ).rejects.toThrow("INVALID_PRICE");
    await expect(sales(date, { bookingClosesAt: "2098-02-15T10:00:00.000Z" })).rejects.toThrow(
      "INVALID_CLOSING_TIME"
    );
    expect(await fresh(date)).toMatchObject({ capacity: 5, pricePence: 4000 });
    const retreat = await event("residential_retreat");
    await expect(sales(retreat, { capacity: 6 })).rejects.toThrow("PLACES_NOT_EDITABLE");
    const cancelled = await event("day_retreat", { status: "cancelled" });
    await expect(sales(cancelled, { capacity: 6 })).rejects.toThrow("EVENT_NOT_EDITABLE");
  });

  it("changes nothing when the live room can't be enlarged", async () => {
    const date = await event("online_workshop", { dailyRoomName: "room" });
    resize.mockRejectedValue(new Error("DAILY_RESIZE_ROOM_FAILED"));
    await expect(sales(date, { capacity: 8 })).rejects.toThrow("DAILY_RESIZE_ROOM_FAILED");
    expect((await fresh(date)).capacity).toBe(5);
  });

  it("moves an event, resets reminders and tells everyone once", async () => {
    const due = new Date("2098-01-10T12:00:00Z");
    const date = await event("online_workshop", {
      dailyRoomName: "room",
      balanceDueAt: due,
      bookingClosesAt: new Date("2098-02-13T18:00:00Z"),
      depositRules: {
        create: {
          depositType: "percentage",
          depositPercentageBasisPoints: 2500,
          balanceDueDaysBeforeStart: 35,
          balanceDueAt: due,
        },
      },
    });
    const booking = await book(date, "asha", {
      balanceDueAt: due,
      liveReminder24hSentAt: new Date(),
      purchaserEmail: address("parent"),
    });
    await book(date, "gone", { bookingStatus: "cancelled" });
    await gift(date);
    await db.eventEmailSend.create({ data: { key: `setup:${run}`, retreatDateId: date.id } });

    const result = await reschedule(date, "2098-02-07T10:00:00.000Z", "2098-02-07T12:00:00.000Z", {
      note: "Sorry for the change.",
    });
    expect(result).toMatchObject({
      from: "10:00-12:00 14th February 2098 (UK time)",
      to: "10:00-12:00 7th February 2098 (UK time)",
      recipientCount: 4,
      closingTimeRemoved: true,
    });
    const saved = await fresh(date);
    expect(saved.startsAt.toISOString()).toBe("2098-02-07T10:00:00.000Z");
    expect(saved.balanceDueAt?.toISOString()).toBe("2098-01-03T10:00:00.000Z");
    expect(saved.bookingClosesAt).toBeNull();
    // The date they agreed to pay by does not move.
    expect(await db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      balanceDueAt: due,
      liveReminder24hSentAt: null,
    });
    expect(await db.eventEmailSend.count({ where: { key: `setup:${run}` } })).toBe(0);
    expect(move).toHaveBeenCalledWith(
      "room",
      new Date("2098-02-07T10:00:00Z"),
      new Date("2098-02-07T13:00:00Z")
    );

    await continueEventMessage(result.messageId!);
    await continueEventMessage(result.messageId!);
    expect(recipients()).toEqual(
      [address("asha"), address("buyer"), address("parent"), address("wrong")].sort()
    );
    expect(email.mock.calls[0][0].textBody).toContain("Sorry for the change.");
  });

  it("previews a move without changing or sending anything", async () => {
    const date = await event("day_retreat");
    await book(date, "asha", { balanceDueAt: new Date("2098-02-10T12:00:00Z") });
    const preview = await rescheduleEvent({
      retreatDateId: date.id,
      actorUserId: coach,
      preview: true,
      change: {
        startsAt: "2098-02-07T10:00:00.000Z",
        endsAt: "2098-02-07T12:00:00.000Z",
        expectedStartsAt: START.toISOString(),
      },
    });
    expect(preview).toMatchObject({ recipientCount: 1, balancesDueAfterStart: 1, messageId: null });
    expect((await fresh(date)).startsAt).toEqual(START);
    expect(await db.eventMessage.count({ where: { retreatDateId: date.id } })).toBe(0);
  });

  it("refuses an unsafe move", async () => {
    const date = await event("online_workshop", { dailyRoomName: "room" });
    const later = ["2098-02-21T10:00:00.000Z", "2098-02-21T12:00:00.000Z"] as const;
    await expect(
      reschedule(date, ...later, { expectedStartsAt: "2098-02-13T10:00:00.000Z" })
    ).rejects.toThrow("EVENT_CHANGED");
    await expect(reschedule(date, later[1], later[0])).rejects.toThrow("INVALID_DATES");
    await expect(
      reschedule(date, "2020-02-21T10:00:00.000Z", "2020-02-21T12:00:00.000Z")
    ).rejects.toThrow("INVALID_DATES");
    await expect(reschedule(date, START.toISOString(), END.toISOString())).rejects.toThrow(
      "DATES_UNCHANGED"
    );
    move.mockRejectedValueOnce(new Error("DAILY_MOVE_ROOM_FAILED"));
    await expect(reschedule(date, ...later)).rejects.toThrow("DAILY_MOVE_ROOM_FAILED");
    expect((await fresh(date)).startsAt).toEqual(START);
    const live = await event("online_workshop", { liveRoomState: "started" });
    await expect(reschedule(live, ...later)).rejects.toThrow("EVENT_NOT_EDITABLE");
  });

  it("keeps the Stirling retreat after its published payment deadline", async () => {
    const existing = await db.retreatDate.findUnique({ where: { externalDateId: stirlingDateId } });
    const date = existing
      ? { ...existing, roomOptions: [] }
      : await event("residential_retreat", { externalDateId: stirlingDateId });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") });
    await expect(
      rescheduleEvent({
        retreatDateId: date.id,
        actorUserId: coach,
        preview: true,
        change: {
          startsAt: "2027-03-05T10:00:00.000Z",
          endsAt: "2027-03-07T10:00:00.000Z",
          expectedStartsAt: date.startsAt.toISOString(),
        },
      })
    ).rejects.toThrow("BEFORE_PAYMENT_DEADLINE");
    vi.useRealTimers();
  });

  it("lets a buyer correct the address, which locks out the wrong one", async () => {
    const date = await event("day_retreat");
    const { id, code } = await gift(date);
    await resendMyRetreatGift({
      giftPurchaseId: id,
      userId: buyer,
      recipientEmail: ` ${address("Right")} `,
    });
    expect(recipients()).toEqual([address("right")]);
    expect((await getGiftRedemptionState(code)) as object).toBeTruthy();
    expect((await db.giftPurchase.findUniqueOrThrow({ where: { id } })).recipientEmail).toBe(
      address("right")
    );
    await expect(resendMyRetreatGift({ giftPurchaseId: id, userId: buyer })).rejects.toThrow(
      "GIFT_RECENTLY_SENT"
    );
    expect((await getMyRetreatGiftPurchases(buyer))[0]).toMatchObject({
      canResend: true,
      sharedByBuyer: false,
    });
  });

  it("sends a surprise gift back to its buyer, never to the recipient", async () => {
    const date = await event("day_retreat");
    const { id } = await gift(date, { deliveryTarget: "buyer" });
    await resendMyRetreatGift({
      giftPurchaseId: id,
      userId: buyer,
      recipientEmail: address("right"),
    });
    expect(recipients()).toEqual([address("buyer")]);
  });

  it("refuses to send a gift that isn't theirs or is no longer waiting", async () => {
    const date = await event("day_retreat");
    const { id } = await gift(date);
    const resend = (giftPurchaseId = id, userId = buyer, recipientEmail?: string) =>
      resendMyRetreatGift({ giftPurchaseId, userId, recipientEmail });
    await expect(resend(id, coach)).rejects.toThrow("NOT_FOUND");
    await expect(resend(id, buyer, "not an address")).rejects.toThrow("INVALID_EMAIL");
    await db.giftPurchase.update({ where: { id }, data: { status: "redeemed" } });
    await expect(resend()).rejects.toThrow("GIFT_ALREADY_REDEEMED");
    const cancelled = await event("day_retreat", { status: "cancelled" });
    await expect(resend((await gift(cancelled)).id)).rejects.toThrow("GIFT_NOT_AVAILABLE");
    expect(email).not.toHaveBeenCalled();
  });

  it("shows a closed page only for events the public has seen", async () => {
    const closed = await event("day_retreat", { status: "closed" });
    expect(await getClosedRetreatBySlug(closed.retreatSlug)).toEqual({
      title: "Test event",
      ended: false,
    });
    const past = await event("day_retreat", {
      status: "completed",
      startsAt: new Date("2020-01-01"),
      endsAt: new Date("2020-01-02"),
    });
    expect((await getClosedRetreatBySlug(past.retreatSlug))?.ended).toBe(true);
    for (const hidden of [
      { status: "draft" },
      { status: "cancelled" },
      { bookingOpensAt: new Date("2098-01-01") },
    ])
      expect(
        await getClosedRetreatBySlug((await event("day_retreat", hidden)).retreatSlug)
      ).toBeNull();
  });
});
