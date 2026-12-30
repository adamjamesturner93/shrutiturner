import { describe, expect, it } from "vitest";
import { currentClearanceStatus, exerciseCleared } from "@/lib/retreats/clearance-policy";
import { eventWallTimeToIso } from "@/lib/retreats/event-time";

describe("exercise clearance", () => {
  it.each(["pending_confirmation", "ready", "pending_review", "not_cleared"] as const)(
    "%s cannot exercise",
    (status) => expect(exerciseCleared(status)).toBe(false)
  );
  it.each(["cleared", "cleared_with_considerations"] as const)("%s can exercise", (status) =>
    expect(exerciseCleared(status)).toBe(true)
  );
  it("needs confirming again when the health information has changed since", () => {
    const clearance = {
      status: "cleared" as const,
      healthRevision: "1",
      confirmedAt: new Date("2027-01-01T00:00Z"),
    };
    expect(currentClearanceStatus(clearance, "1")).toBe("cleared");
    expect(currentClearanceStatus(clearance, "2")).toBe("pending_confirmation");
    expect(currentClearanceStatus(null, "1")).toBe("pending_confirmation");
  });
});

describe("event times around clock changes", () => {
  it("uses British Summer Time in April", () =>
    expect(eventWallTimeToIso("2027-04-01T00:00", "Europe/London")).toBe(
      "2027-03-31T23:00:00.000Z"
    ));
  it("rejects times skipped when the clocks go forward", () =>
    expect(() => eventWallTimeToIso("2027-03-28T01:30", "Europe/London")).toThrow());
});
