import { describe, expect, it } from "vitest";
import { safeVercelUrl } from "@/lib/analytics/vercel";

describe("safeVercelUrl", () => {
  it.each([
    ["/coaching?email=a%40b.com#secret", "/coaching"],
    ["/retreats/balance/abc123secret?x=1", "/retreats/balance/[token]"],
    ["/app/login#code=123456", "/app/login"],
    ["/gift/redeem/GIFT-1", "/gift/redeem/[code]"],
    ["/r/ALICE20", "/r/[code]"],
    [
      "/dashboard/retreats/registration/attendee?token=secret",
      "/dashboard/retreats/registration/[id]",
    ],
    ["/dashboard/retreats/cm1abc", "/dashboard/retreats/[id]"],
    ["/admin/members/cm1abc", "/admin/members/[id]"],
    ["/retreats/a-weekend-to-unwind", "/retreats/a-weekend-to-unwind"],
    ["/dashboard/membership", "/dashboard/membership"],
    [
      "/coaching?utm_source=instagram&utm_medium=social&token=x",
      "/coaching?utm_source=instagram&utm_medium=social",
    ],
    ["/coaching?utm_source=alice&utm_medium=social", "/coaching"],
  ])("%s", (input, expected) => {
    expect(safeVercelUrl(`https://shrutiturner.co.uk${input}`)).toBe(
      `https://shrutiturner.co.uk${expected}`
    );
  });
  it("drops an unreadable address", () => expect(safeVercelUrl("nope")).toBeNull());
});
