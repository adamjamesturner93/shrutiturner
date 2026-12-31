import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findBookingsMock = vi.fn();
const updateBookingsMock = vi.fn();
const sendEmailMock = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    retreatBooking: {
      findMany: findBookingsMock,
      updateMany: updateBookingsMock,
    },
    retreatDate: {
      findMany: vi.fn(),
      findUniqueOrThrow: vi.fn(async () => ({ requiresOfferingClearance: false })),
    },
    giftPurchase: { findMany: vi.fn(async () => []), updateMany: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: sendEmailMock,
}));

vi.mock("@/lib/retreats/service", () => ({ setUpRetreatOnlineRoom: vi.fn() }));
vi.mock("@/lib/retreats/live-service", () => ({ purgeExpiredRetreatChat: vi.fn() }));
vi.mock("@/lib/retreats/event-cancellation", () => ({
  retryPendingEventCancellationRefunds: vi.fn(),
}));
vi.mock("@/lib/app-url", () => ({
  buildAbsoluteUrl: (path: string) => `https://studio.example${path}`,
}));

const { processRetreatLiveReminders } = await import("@/lib/retreats/live-jobs");

const booking = (id: string, startsAt: string) => ({
  id,
  attendeeFirstName: "Asha",
  attendeeEmail: `${id}@example.com`,
  attendeeUserId: "user_1",
  retreatDateId: "event_1",
  bookedAt: new Date("2027-01-01T09:00:00Z"),
  attendees: [],
  liveReminder24hSentAt: null as Date | null,
  retreatDate: {
    retreatType: "online",
    eventKind: "online_workshop",
    retreatLocationSnapshot: "Online",
    retreatTitleSnapshot: "Online Workshop",
    startsAt: new Date(startsAt),
    timezone: "Europe/London",
  },
});

describe("online workshop reminders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date("2027-02-13T08:20:00Z"), toFake: ["Date"] });
    updateBookingsMock.mockResolvedValue({ count: 1 });
    sendEmailMock.mockResolvedValue({ id: "delivery_1" });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("claims the reminder, then sends a stable website link the day before", async () => {
    findBookingsMock.mockResolvedValue([booking("booking_1", "2027-02-14T19:30:00Z")]);
    expect((await processRetreatLiveReminders()).sent24h).toBe(1);
    expect(updateBookingsMock.mock.invocationCallOrder[0]).toBeLessThan(
      sendEmailMock.mock.invocationCallOrder[0]
    );
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: "Online Workshop is coming up tomorrow",
        retryable: false,
        textBody: expect.stringContaining(
          "https://studio.example/dashboard/retreats/booking_1/live"
        ),
      })
    );
    expect(JSON.stringify(sendEmailMock.mock.calls[0][0])).not.toContain("daily.example");
  });

  it("sends nothing for workshops today or in two days, or already reminded", async () => {
    findBookingsMock.mockResolvedValue([
      booking("today", "2027-02-13T18:00:00Z"),
      booking("later", "2027-02-15T07:00:00Z"),
      { ...booking("done", "2027-02-14T09:30:00Z"), liveReminder24hSentAt: new Date() },
    ]);
    expect((await processRetreatLiveReminders()).sent24h).toBe(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("counts days in the workshop's timezone when the clocks change", async () => {
    vi.setSystemTime(new Date("2027-03-27T08:20:00Z"));
    // 00:30 on Monday 29 March in London, but still Sunday in UTC.
    findBookingsMock.mockResolvedValue([booking("monday", "2027-03-28T23:30:00Z")]);
    expect((await processRetreatLiveReminders()).sent24h).toBe(0);
  });

  it("does not send when another worker already claimed the reminder", async () => {
    findBookingsMock.mockResolvedValue([booking("booking_1", "2027-02-14T09:30:00Z")]);
    updateBookingsMock.mockResolvedValue({ count: 0 });
    expect((await processRetreatLiveReminders()).sent24h).toBe(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("still reminds everyone else when one email fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    findBookingsMock.mockResolvedValue([
      booking("bad", "2027-02-14T09:30:00Z"),
      booking("good", "2027-02-14T09:30:00Z"),
    ]);
    sendEmailMock.mockRejectedValueOnce(new Error("bad address"));
    expect((await processRetreatLiveReminders()).sent24h).toBe(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
  });
});
