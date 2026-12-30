import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyPostmarkWebhookMock = vi.fn();
const ingestPostmarkEventMock = vi.fn();

vi.mock("@/lib/postmark/webhook-service", () => ({
  verifyPostmarkWebhook: verifyPostmarkWebhookMock,
  ingestPostmarkEvent: ingestPostmarkEventMock,
}));

const route = await import("@/app/api/webhooks/postmark/route");

describe("POST /api/webhooks/postmark", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.POSTMARK_WEBHOOK_SECRET = "postmark-secret";
    verifyPostmarkWebhookMock.mockReturnValue(true);
    ingestPostmarkEventMock.mockResolvedValue(undefined);
  });

  it("returns 501 when the webhook secret is missing", async () => {
    delete process.env.POSTMARK_WEBHOOK_SECRET;

    const response = await route.POST(
      new Request("http://localhost/api/webhooks/postmark", { method: "POST" })
    );

    expect(response.status).toBe(501);
    await expect(response.json()).resolves.toEqual({
      message: "POSTMARK_WEBHOOK_SECRET is not configured.",
    });
  });

  it("returns 401 for invalid credentials", async () => {
    verifyPostmarkWebhookMock.mockReturnValue(false);

    const response = await route.POST(
      new Request("http://localhost/api/webhooks/postmark", {
        method: "POST",
        headers: {
          authorization: "Basic bad",
        },
        body: JSON.stringify({ RecordType: "Delivered" }),
      })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      message: "Invalid Postmark webhook credentials.",
    });
  });

  it("accepts array payloads and ingests each event", async () => {
    const payload = [{ RecordType: "Delivered" }, { RecordType: "Open" }];

    const response = await route.POST(
      new Request("http://localhost/api/webhooks/postmark", {
        method: "POST",
        headers: {
          authorization: "Basic ok",
        },
        body: JSON.stringify(payload),
      })
    );

    expect(response.status).toBe(200);
    expect(ingestPostmarkEventMock).toHaveBeenCalledTimes(2);
    await expect(response.json()).resolves.toEqual({ ok: true, processed: 2 });
  });

  it("returns 400 for invalid JSON payloads", async () => {
    const response = await route.POST(
      new Request("http://localhost/api/webhooks/postmark", {
        method: "POST",
        headers: {
          authorization: "Basic ok",
        },
        body: "{not-json}",
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Invalid JSON payload." });
  });

  it("asks Postmark to retry when an event cannot be saved", async () => {
    ingestPostmarkEventMock.mockRejectedValue(new Error("database unavailable"));
    const response = await route.POST(
      new Request("http://localhost/api/webhooks/postmark", {
        method: "POST",
        headers: { authorization: "Basic ok" },
        body: JSON.stringify({ RecordType: "Bounce" }),
      })
    );
    expect(response.status).toBe(500);
  });
});
