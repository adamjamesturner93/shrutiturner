import { describe, expect, it } from "vitest";
import {
  getChosenConditions,
  showCondition,
  showConditions,
  showPeople,
} from "@/lib/privacy/totals-rules";

describe("what a total may show", () => {
  it.each([
    [6, 6, null],
    [6, 2, null],
    [9, 5, null],
    [14, 6, 6],
    [10, 5, 5],
    [14, 0, null],
  ])("of %i people, %i with a condition shows %s", (asked, withIt, shown) => {
    expect(showCondition(withIt, asked)).toBe(shown);
  });

  it("says fewer than 5 for small groups", () => {
    expect(showPeople(4)).toBeNull();
    expect(showPeople(5)).toBe(5);
  });

  it("drops any condition that can't be shown", () => {
    expect(showConditions({ asthma: 6, diabetes: 4, pregnant: 10 }, 12)).toEqual({ asthma: 6 });
  });
});

describe("conditions that are counted", () => {
  it("reads both shapes a declaration was saved in", () => {
    expect(getChosenConditions({ conditions: { asthma: true, diabetes: false } })).toEqual([
      "asthma",
    ]);
    expect(
      getChosenConditions({ conditions: [{ conditionKey: "asthma", detail: "mild" }] })
    ).toEqual(["asthma"]);
  });

  it("never counts notes, or anything that isn't on the website's list", () => {
    expect(
      getChosenConditions({
        additionalNotes: "diabetes",
        details: { diabetes: "type 1" },
        conditions: { something_else: true },
      })
    ).toEqual([]);
    expect(getChosenConditions(null)).toEqual([]);
  });
});
