import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getBookingBalance, isConfirmedRetreatBooking } from "@/lib/retreats/operations";
import {
  bookingGuests,
  RetreatAttendeeWorkspace,
  RetreatOperationsOverview,
} from "@/components/admin/retreat-operations";
import type { AdminRetreatDetailDto } from "@/lib/api/types";
describe("operational counts", () => {
  it.each(["residential_retreat", "in_person_workshop", "online_workshop"])(
    "counts reserved gift places under the recipient for %s until redemption",
    (eventKind) => {
      const retreat = {
        eventKind,
        roomUnits: [],
        capacity: 8,
        bookings: Array.from({ length: 4 }, (_, index) => ({
          id: `booking-${index}`,
          bookingStatus: "paid_in_full",
          attendeeCount: 1,
          attendeeName: index === 0 ? "Buyer" : `Attendee ${index}`,
          attendeeEmail: `attendee${index}@example.test`,
          purchaserName: index === 0 ? "Buyer" : `Attendee ${index}`,
          instalments: [],
          addons: [],
        })),
        gifts: [
          {
            id: "gift-purchased",
            status: "purchased",
            guestCount: 1,
            purchaserName: "Buyer",
            recipientName: "Gift recipient",
            recipientEmail: "recipient@example.test",
          },
          {
            id: "gift-redeemed",
            status: "redeemed",
            guestCount: 1,
            recipientName: "Redeemed guest",
          },
          { id: "gift-refunded", status: "refunded", guestCount: 1 },
          { id: "gift-pending", status: "pending_payment", guestCount: 1 },
        ],
      } as AdminRetreatDetailDto;

      const roster = renderToStaticMarkup(
        createElement(RetreatAttendeeWorkspace, { retreat, reload: async () => {} })
      );
      expect(roster).toContain("Gift recipient");
      expect(roster).toContain("Awaiting gift redemption");
      expect(roster).toContain("4 bookings · 1 gift · 5 guests");
      expect(roster).not.toContain("Redeemed guest");

      const overview = renderToStaticMarkup(
        createElement(RetreatOperationsOverview, { retreat, navigate: () => {} })
      );
      expect(overview).toContain("5 / 8");
    }
  );
  it("excludes pending and cancelled bookings from confirmed totals", () => {
    expect(isConfirmedRetreatBooking("pending")).toBe(false);
    expect(isConfirmedRetreatBooking("cancelled")).toBe(false);
    expect(isConfirmedRetreatBooking("balance_due")).toBe(true);
  });
  it("separates partial outstanding and overdue instalments", () => {
    expect(
      getBookingBalance(
        {
          totalPricePence: 91000,
          depositPaidPence: 18200,
          balancePaidPence: 10000,
          instalments: [
            {
              id: "1",
              kind: "balance",
              label: "Balance",
              sequence: 2,
              status: "pending",
              amountPence: 72800,
              dueAt: "2026-09-01",
              paidAt: null,
            },
          ],
        },
        new Date("2026-09-09")
      )
    ).toEqual({ outstandingPence: 62800, overduePence: 62800 });
  });
  it("represents every reserved person even if guest details have not arrived", () => {
    const booking = {
      id: "b1",
      attendeeCount: 2,
      attendeeName: "Alex",
      attendeeEmail: "alex@example.com",
      attendees: [],
    } as AdminRetreatDetailDto["bookings"][number];
    const guests = bookingGuests(booking);
    expect(guests).toHaveLength(2);
    expect(guests[1].missing).toEqual(["guest_details"]);
    expect(guests[1].complete).toBe(false);
  });
});
