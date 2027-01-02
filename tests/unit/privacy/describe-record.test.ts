import { describe, expect, it } from "vitest";
import { describeRecord } from "@/lib/privacy/describe-record";

const base = { occurredAt: "2026-03-01T10:00:00.000Z", endsAt: null };

describe("describing a private record", () => {
  it("reads both ways declarations have been saved", () => {
    const expected = { label: "Health conditions", value: "Knee: Old injury\nHip" };
    const list = {
      conditions: [
        { conditionKey: "knee_pain_injury", detail: "Old injury" },
        { conditionKey: "hip_pain_injury", detail: null },
      ],
    };
    const byKey = {
      conditions: { knee_pain_injury: true, hip_pain_injury: true, back_pain_injury: false },
      details: { knee_pain_injury: "Old injury" },
    };
    for (const declaration of [list, byKey])
      expect(
        describeRecord({ ...base, type: "health_declaration", data: { declaration } }).rows
      ).toContainEqual(expected);
  });

  it("shows every answer, in plain words", () => {
    const result = describeRecord({
      ...base,
      type: "activity",
      endsAt: "2026-03-02T10:00:00.000Z",
      data: {
        kind: "residential_retreat",
        bookedBySomeoneElse: false,
        bookedAt: "2026-01-05T09:30:00.000Z",
        attendance: [{ joinedAt: "2026-03-01T10:00:00.000Z", leftAt: null }],
      },
    });
    expect(result.when).toBe("1 March 2026 to 2 March 2026");
    expect(result.rows).toEqual([
      { label: "Kind", value: "Residential retreat" },
      { label: "Booked by someone else", value: "No" },
      { label: "Booked at", value: "5 January 2026 at 09:30" },
      { label: "Attendance 1: joined at", value: "1 March 2026 at 10:00" },
    ]);
  });

  it("says when coaching hasn't ended", () => {
    expect(describeRecord({ ...base, type: "activity", data: {} }).when).toBe(
      "1 March 2026, still current"
    );
  });
});
