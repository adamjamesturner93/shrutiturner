import { describe, expect, it } from "vitest";
import { getOnlineCancellationNote, getWorkshopWhen } from "@/lib/retreats/presentation";

describe("workshop dates and cancellation", () => {
  it("gives the day, times and time zone together", () => {
    expect(getWorkshopWhen("2027-02-14T09:30:00Z", "2027-02-14T12:30:00Z").full).toBe(
      "Sunday 14 February 2027 · 9.30 am–12.30 pm UK time"
    );
  });

  it("uses the event's own time zone, summer time and whole hours", () => {
    expect(getWorkshopWhen("2027-07-01T17:00:00Z", "2027-07-01T18:30:00Z").time).toBe(
      "6 pm–7.30 pm UK time"
    );
    expect(
      getWorkshopWhen("2027-02-14T23:00:00Z", "2027-02-15T00:30:00Z", "America/New_York").full
    ).toBe("Sunday 14 February 2027 · 6 pm–7.30 pm New York time");
  });

  it("names both days when an event passes midnight", () => {
    expect(getWorkshopWhen("2027-02-14T22:00:00Z", "2027-02-15T00:30:00Z").time).toBe(
      "10 pm–Monday 15 February 2027, 12.30 am UK time"
    );
  });

  it("works out the cancellation cut-off and deduction", () => {
    const note = (totalPence: number) =>
      getOnlineCancellationNote({
        startsAt: "2027-02-14T09:30:00Z",
        timezone: "Europe/London",
        totalPence,
        currency: "GBP",
      });
    expect(note(5000)).toBe(
      "Cancel before 9.30 am UK time on 31 January 2027 for a refund less £10 per booking. From then on, bookings are non-refundable."
    );
    expect(note(12500)).toContain("less £12.50 per booking");
  });
});
