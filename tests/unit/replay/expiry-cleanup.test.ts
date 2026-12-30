import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, update, deleteRecording } = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  deleteRecording: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { replayAsset: { findMany, update } } }));
vi.mock("@/lib/daily/service", () => ({ deleteRecording }));

import { cleanupExpiredReplayAssets } from "@/lib/replay/service";

describe("cleanupExpiredReplayAssets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    update.mockResolvedValue({});
  });

  it("still deletes expired recordings of retired classes and programmes", async () => {
    findMany.mockResolvedValue([
      { id: "class", resourceType: "class_instance", dailyRecordingId: "recording-class" },
      { id: "retreat", resourceType: "retreat_date", dailyRecordingId: "recording-retreat" },
    ]);

    await expect(cleanupExpiredReplayAssets()).resolves.toMatchObject({
      processed: 2,
      deleted: 2,
      failed: 0,
    });

    expect(findMany.mock.calls[0][0].where).not.toHaveProperty("resourceType");
    expect(deleteRecording.mock.calls.flat()).toEqual(["recording-class", "recording-retreat"]);
  });
});
