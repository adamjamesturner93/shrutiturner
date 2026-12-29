import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StirlingBooking } from "@/components/stirling-booking";
import type { RetreatCombinedContent } from "@/lib/content/types";

type EventDate = RetreatCombinedContent["dates"][number];
const room = {
  id: "private",
  label: "Private room",
  description: "",
  type: "private",
  bookingUnit: "whole_room",
  guestsIncluded: 1,
  capacity: 1,
  availableSpots: 1,
  isWaitlistOnly: false,
  normalPricePence: 55000,
  bathroomType: "private",
  bedSetup: "convertible_double_twin",
  ratePlans: [
    { guestCount: 1, totalPricePence: 55000, currency: "GBP" },
    { guestCount: 2, totalPricePence: 90000, currency: "GBP" },
  ],
} as unknown as EventDate["roomOptions"][number];

function panel(values: Partial<EventDate>, guestCount: number) {
  const date = {
    id: "date",
    startDate: "2027-06-11T14:00:00.000Z",
    endDate: "2027-06-13T10:00:00.000Z",
    eventKind: "residential_retreat",
    bookingOpen: true,
    availableSpaces: 2,
    totalSpaces: 40,
    roomOptions: [room],
    ...values,
  } as unknown as EventDate;
  const nothing = () => {};
  return renderToStaticMarkup(
    createElement(StirlingBooking, {
      date,
      slug: "weekend",
      normalPrice: 0,
      money: (pence: number) => `£${pence / 100}`,
      currency: "GBP",
      room,
      guestCount,
      bedPreference: "twin",
      totalPence: 55000,
      dueTodayPence: 13750,
      checkoutHref: "/checkout",
      giftHref: "/checkout?gift=1",
      giftLabel: "Buy as a gift",
      contactHref: "/contact",
      onGuestCountChange: nothing,
      onBedPreferenceChange: nothing,
      onRoomChange: nothing,
    })
  );
}
const canBuy = (html: string) => [
  html.includes('href="/checkout"'),
  html.includes('href="/checkout?gift=1"'),
];
const pairButton = (html: string) => /<button[^>]*>2 people<\/button>/.exec(html)![0];

describe("booking panel", () => {
  it("lets two people book the last private room", () => {
    const html = panel({}, 2);
    expect(canBuy(html)).toEqual([true, true]);
    expect(pairButton(html)).not.toContain("disabled=");
  });

  it("offers one booking only when one place is left", () => {
    expect(canBuy(panel({ availableSpaces: 1 }, 1))).toEqual([true, true]);
    const html = panel({ availableSpaces: 1 }, 2);
    expect(canBuy(html)).toEqual([false, false]);
    expect(pairButton(html)).toContain("disabled=");
    expect(html).toContain("There’s one place left.");
    expect(html).not.toContain("From £450");
  });

  it.each([{ bookingOpen: false }, { availableSpaces: 0 }])(
    "stops bookings and gifts when a room is free but the date isn't: %o",
    (values) => expect(canBuy(panel(values, 1))).toEqual([false, false])
  );
});
