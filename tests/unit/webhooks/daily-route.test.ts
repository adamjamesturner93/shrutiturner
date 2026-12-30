import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyDailyWebhookAuthorizationMock = vi.fn();
const findRetreatDateMock = vi.fn();
const recordRetreatAttendanceEventMock = vi.fn();

vi.mock("@/lib/daily/service", () => ({
  verifyDailyWebhookAuthorization: verifyDailyWebhookAuthorizationMock,
}));

vi.mock("@/lib/retreats/live-service", () => ({
  recordRetreatAttendanceEvent: recordRetreatAttendanceEventMock,
}));

vi.mock("@/lib/db", () => ({
  db: {
    retreatDate: {
      findFirst: findRetreatDateMock,
    },
  },
}));

const route = await import("@/app/api/webhooks/daily/route");

describe("POST /api/webhooks/daily", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyDailyWebhookAuthorizationMock.mockReturnValue(true);
    findRetreatDateMock.mockResolvedValue(null);
  });

  it("returns 401 when authorization fails", async () => {
    verifyDailyWebhookAuthorizationMock.mockReturnValue(false);

    const response = await route.POST(
      new Request("http://localhost/api/webhooks/daily", {
        method: "POST",
        body: "{}",
      })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ message: "Unauthorized" });
  });

  it("ignores malformed payloads", async () => {
    const response = await route.POST(
      new Request("http://localhost/api/webhooks/daily", {
        method: "POST",
        body: JSON.stringify({ event: "participant.joined" }),
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ignored: true });
    expect(recordRetreatAttendanceEventMock).not.toHaveBeenCalled();
  });

  it("ignores events for unknown rooms", async () => {
    const response = await route.POST(
      new Request("http://localhost/api/webhooks/daily", {
        method: "POST",
        body: JSON.stringify({
          event: "participant.left",
          room_name: "missing-room",
          participant: {
            user_id: "user_123",
            session_id: "daily-participant",
          },
        }),
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ignored: true });
    expect(recordRetreatAttendanceEventMock).not.toHaveBeenCalled();
  });

  it("records join events for retreat rooms", async () => {
    findRetreatDateMock.mockResolvedValue({ id: "retreat_date_123" });
    const payload = {
      event: "participant.joined",
      room_name: "retreat-room",
      participant: { user_id: "user_123", session_id: "daily-retreat-session" },
      occurred_at: "2026-08-09T12:00:00.000Z",
    };
    const response = await route.POST(
      new Request("http://localhost/api/webhooks/daily", {
        method: "POST",
        body: JSON.stringify(payload),
      })
    );
    expect(response.status).toBe(200);
    expect(recordRetreatAttendanceEventMock).toHaveBeenCalledWith({
      retreatDateId: "retreat_date_123",
      userId: "user_123",
      type: "joined",
      dailySessionId: "daily-retreat-session",
      occurredAt: new Date("2026-08-09T12:00:00.000Z"),
    });
  });
});
