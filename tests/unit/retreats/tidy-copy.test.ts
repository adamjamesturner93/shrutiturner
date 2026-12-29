import { describe, expect, it } from "vitest";
import { evenBullets, sentenceCase, withRealNewlines } from "@/lib/retreats/tidy-copy";
import {
  getBookableRates,
  getRetreatStartingPrice,
  getSelectableRates,
} from "@/lib/retreats/presentation";
import type { RetreatCombinedContent } from "@/lib/content/types";

describe("event copy", () => {
  it("turns escaped newlines into line breaks at any depth and leaves other values alone", () => {
    const start = new Date(0);
    expect(
      withRealNewlines({ a: "One\\n\\nTwo", b: [{ c: "x\\r\\ny" }], d: 4, e: null, start })
    ).toEqual({ a: "One\n\nTwo", b: [{ c: "x\ny" }], d: 4, e: null, start });
  });

  it("ends a list's bullets consistently", () => {
    expect(evenBullets(["You love a walk.", "You would like a rest", "Really?"])).toEqual([
      "You love a walk.",
      "You would like a rest.",
      "Really?",
    ]);
    expect(evenBullets(["Warm layers", " A book "])).toEqual(["Warm layers", "A book"]);
  });

  it("uses sentence case but keeps names", () => {
    expect(sentenceCase("1:1 Movement Session with Shruti", ["Shruti"])).toBe(
      "1:1 movement session with Shruti"
    );
    expect(sentenceCase("Movement Session", [])).toBe("Movement session");
  });
});

describe("starting price", () => {
  type EventDate = RetreatCombinedContent["dates"][number];
  const room = (id: string, spots: number, plans: [number, number][]) => ({
    id,
    availableSpots: spots,
    isWaitlistOnly: false,
    normalPricePence: plans[0][1],
    ratePlans: plans.map(([guestCount, totalPricePence]) => ({ guestCount, totalPricePence })),
  });
  const date = (eventKind: string, rooms: unknown[], availableSpaces = 10) =>
    ({ eventKind, availableSpaces, roomOptions: rooms }) as unknown as EventDate;

  it("is per person for a residential retreat and ignores sold-out rooms", () => {
    const shared = room("shared", 0, [[1, 40000]]);
    const whole = room("private", 1, [
      [1, 55000],
      [2, 90000],
    ]);
    expect(getRetreatStartingPrice(date("residential_retreat", [shared, whole]), 0)).toEqual({
      lowestPricePence: 45000,
      isFromPrice: true,
      perPerson: true,
    });
  });

  it("still shows a price when everything has sold out", () => {
    const sold = date("residential_retreat", [room("shared", 0, [[1, 40000]])]);
    expect(getRetreatStartingPrice(sold, 0).lowestPricePence).toBe(40000);
  });

  it("is the single ticket for a workshop, and only a from-price while a pair still fits", () => {
    const ticket = room("ticket", 5, [
      [1, 3500],
      [2, 5000],
    ]);
    expect(getRetreatStartingPrice(date("online_workshop", [ticket]), 0)).toEqual({
      lowestPricePence: 3500,
      isFromPrice: true,
      perPerson: false,
    });
    expect(getRetreatStartingPrice(date("online_workshop", [ticket], 1), 0).isFromPrice).toBe(
      false
    );
  });
});

describe("bookable prices", () => {
  type EventDate = RetreatCombinedContent["dates"][number];
  type Room = EventDate["roomOptions"][number];
  const room = (spots: number, plans: [number, number][]) =>
    ({
      id: `room-${plans[0][1]}`,
      availableSpots: spots,
      isWaitlistOnly: false,
      normalPricePence: plans[0][1],
      ratePlans: plans.map(([guestCount, totalPricePence]) => ({ guestCount, totalPricePence })),
    }) as unknown as Room;
  const date = (roomOptions: Room[], values: Partial<EventDate> = {}) =>
    ({
      eventKind: "residential_retreat",
      availableSpaces: 10,
      bookingOpen: true,
      roomOptions,
      ...values,
    }) as unknown as EventDate;
  const whole = room(1, [
    [1, 55000],
    [2, 90000],
  ]);
  const guests = (event: EventDate, option = whole) =>
    getBookableRates(event, option).map((rate) => rate.guestCount);
  const from = (event: EventDate) => getRetreatStartingPrice(event, 0).lowestPricePence;

  it("lets two people share the one private room that is left", () => {
    const event = date([whole], { availableSpaces: 2 });
    expect(guests(event)).toEqual([1, 2]);
    expect(from(event)).toBe(45000);
  });

  it("drops the two-person price when one place is left", () => {
    const event = date([whole], { availableSpaces: 1 });
    expect(guests(event)).toEqual([1]);
    expect(from(event)).toBe(55000);
  });

  it("leaves out a sold-out cheapest room", () => {
    expect(from(date([room(0, [[1, 42500]]), room(1, [[1, 55000]])]))).toBe(55000);
  });

  it("offers nothing on a closed or full date, even with a room free", () => {
    for (const values of [{ bookingOpen: false }, { availableSpaces: 0 }]) {
      const event = date([whole], values);
      expect(guests(event)).toEqual([]);
      // The usual price still shows on the page.
      expect(getSelectableRates(event, whole)).toHaveLength(2);
    }
  });

  it("needs a ticket for each person at an online workshop", () => {
    const tickets = (spots: number) =>
      room(spots, [
        [1, 3500],
        [2, 5000],
      ]);
    const online = (spots: number) => date([tickets(spots)], { eventKind: "online_workshop" });
    expect(guests(online(1), tickets(1))).toEqual([1]);
    expect(guests(online(2), tickets(2))).toEqual([1, 2]);
  });
});
