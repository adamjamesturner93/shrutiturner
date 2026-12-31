import { expect, it } from "vitest";
import { getPlacesLabel } from "@/lib/retreats/presentation";

it.each([
  [0, [0], "Sold out"],
  [4, [0, 0], "Sold out"],
  [3, [3], "Few places left"],
  [4, [4], null],
  [5, [0, 5], null],
])("labels %i places with rooms %j as %s", (availableSpaces, rooms, label) => {
  const roomOptions = rooms.map((availableSpots) => ({ availableSpots }));
  expect(getPlacesLabel({ availableSpaces, roomOptions })).toBe(label);
});
