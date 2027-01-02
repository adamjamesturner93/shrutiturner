import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findRetreatDate = vi.hoisted(() => vi.fn());
const recordAttendance = vi.hoisted(() => vi.fn());
const syncReplay = vi.hoisted(() => vi.fn());
const handleWorkshop = vi.hoisted(() => vi.fn().mockResolvedValue(false));
vi.mock("@/lib/db", () => ({ db: { retreatDate: { findFirst: findRetreatDate } } }));
vi.mock("@/lib/retreats/live-service", () => ({ recordRetreatAttendanceEvent: recordAttendance }));
vi.mock("@/lib/replay/service", () => ({ syncReplayAssetFromDailyWebhook: syncReplay }));
vi.mock("@/lib/retreats/workshop-recording", () => ({
  handleWorkshopRecordingEvent: handleWorkshop,
}));

import { POST } from "@/app/api/webhooks/daily/route";

const secret = Buffer.from("webhook-test-secret").toString("base64");

function send(
  body: unknown,
  options: { timestamp?: string; signature?: string; pretty?: boolean } = {}
) {
  const timestamp = options.timestamp ?? String(Date.now());
  const signature =
    options.signature ??
    createHmac("sha256", Buffer.from(secret, "base64"))
      .update(`${timestamp}.${JSON.stringify(body)}`)
      .digest("base64");
  return POST(
    new Request("http://localhost/api/webhooks/daily", {
      method: "POST",
      headers: { "X-Webhook-Signature": signature, "X-Webhook-Timestamp": timestamp },
      body: JSON.stringify(body, null, options.pretty ? 2 : undefined),
    })
  );
}

const joined = {
  type: "participant.joined",
  event_ts: 1708972279.961,
  payload: {
    joined_at: 1708972279.96,
    session_id: "session-1",
    room: "class-retreat-1",
    user_id: "user-1",
    owner: false,
  },
};

describe("POST /api/webhooks/daily", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("DAILY_WEBHOOK_SECRET", secret);
    findRetreatDate.mockResolvedValue({ id: "date-1" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["a wrong signature", { signature: Buffer.from("wrong").toString("base64") }],
    ["an old timestamp", { timestamp: String(Date.now() - 2 * 60 * 60 * 1000) }],
  ])("rejects %s", async (_label, options) => {
    expect((await send(joined, options)).status).toBe(401);
    expect(recordAttendance).not.toHaveBeenCalled();
  });

  it("rejects everything when no secret is configured", async () => {
    vi.stubEnv("DAILY_WEBHOOK_SECRET", "");
    expect((await send(joined)).status).toBe(401);
  });

  it("accepts Daily's registration check, timestamps in seconds and reformatted bodies", async () => {
    expect((await send({ test: "test" })).status).toBe(200);
    expect(
      (await send(joined, { timestamp: String(Math.floor(Date.now() / 1000)), pretty: true }))
        .status
    ).toBe(200);
  });

  it("records joins and leaves from Daily's documented payload", async () => {
    await send(joined);
    expect(recordAttendance).toHaveBeenLastCalledWith({
      retreatDateId: "date-1",
      userId: "user-1",
      type: "joined",
      dailySessionId: "session-1",
      occurredAt: new Date(1708972279960),
    });
    await send({ ...joined, type: "participant.left", event_ts: 1708972300 });
    expect(recordAttendance).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "left", occurredAt: new Date(1708972300000) })
    );
  });

  it("does not count hosts, and does not fail for people without a booking", async () => {
    await send({ ...joined, payload: { ...joined.payload, owner: true } });
    expect(recordAttendance).not.toHaveBeenCalled();
    recordAttendance.mockRejectedValueOnce(new Error("FORBIDDEN"));
    expect((await send(joined)).status).toBe(200);
  });

  it("asks Daily to retry after a temporary failure", async () => {
    recordAttendance.mockRejectedValueOnce(new Error("database unavailable"));
    expect((await send(joined)).status).toBe(500);
  });

  it("passes finished recordings on with their times", async () => {
    await send({
      type: "recording.ready-to-download",
      payload: {
        recording_id: "recording-1",
        room_name: "class-retreat-1",
        status: "finished",
        start_ts: 1708972279,
        duration: 60,
      },
    });
    expect(syncReplay).toHaveBeenCalledWith(
      expect.objectContaining({
        recordingId: "recording-1",
        roomName: "class-retreat-1",
        status: "finished",
        startedAt: "2024-02-26T18:31:19.000Z",
        completedAt: "2024-02-26T18:32:19.000Z",
      })
    );
  });

  it("leaves an educational workshop's recordings to their own handler", async () => {
    syncReplay.mockClear();
    handleWorkshop.mockResolvedValueOnce(true);
    const response = await send({
      type: "recording.error",
      payload: { room_name: "class-retreat-2", error_msg: "disk full" },
    });
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(handleWorkshop).toHaveBeenLastCalledWith(
      expect.objectContaining({ roomName: "class-retreat-2", failed: true, error: "disk full" })
    );
    expect(syncReplay).not.toHaveBeenCalled();
  });

  it("ignores rooms that are not ours", async () => {
    findRetreatDate.mockResolvedValue(null);
    await expect((await send(joined)).json()).resolves.toEqual({ ignored: true });
  });
});
