import { expect, it } from "vitest";
import { pairSavings } from "@/lib/retreats/pair-savings";

it.each([
  [3500, 5000, "Book together and save £10 each"],
  [3000, 5000, "Book together and save £5 each"],
  [3500, 5001, "Book together and save £19.99 in total"],
  [2500, 5000, ""],
  [2400, 5000, ""],
])("compares the active ticket prices", (single: number, pair: number, expected: string) => {
  expect(pairSavings(single, pair)).toBe(expected);
});
