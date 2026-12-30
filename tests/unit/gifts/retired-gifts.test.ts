import { beforeEach, describe, expect, it, vi } from "vitest";

const { findGift, findUser } = vi.hoisted(() => ({ findGift: vi.fn(), findUser: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  db: { giftPurchase: { findUnique: findGift }, user: { findUnique: findUser } },
}));

import { getGiftRedemptionState, redeemGiftPurchase } from "@/lib/gifts/service";

describe("gifts for retired small-group programmes", () => {
  beforeEach(() => {
    findUser.mockResolvedValue({ id: "user", email: "recipient@example.test" });
    findGift.mockResolvedValue({
      id: "gift",
      code: "code",
      type: "small_group",
      status: "purchased",
      expiresAt: null,
      cancellationRequests: [],
    });
  });

  it("shows the gift as invalid", async () => {
    await expect(getGiftRedemptionState("code")).resolves.toEqual({ state: "invalid", gift: null });
  });

  it("refuses redemption", async () => {
    await expect(redeemGiftPurchase({ code: "code", userId: "user" })).rejects.toThrow(
      "INVALID_GIFT"
    );
  });
});
