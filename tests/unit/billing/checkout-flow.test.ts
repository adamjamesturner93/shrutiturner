import { describe, expect, it } from "vitest";
import { firstSearchParam } from "@/lib/billing/checkout-flow";

describe("checkout-flow helpers", () => {
  it("normalises repeated search params to their first value", () => {
    expect(firstSearchParam(["first", "second"])).toBe("first");
    expect(firstSearchParam(undefined)).toBe("");
  });
});
