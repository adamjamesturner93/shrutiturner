import { describe, expect, it } from "vitest";
import { buildCalendarInvite } from "@/lib/email";

const event = {
  uid: "event-date_1",
  updatedAt: new Date("2026-03-01T00:00:00.000Z"),
  eventName: "Online workshop",
  startTime: new Date("2026-03-25T18:00:00.000Z"),
  endTime: new Date("2026-03-25T18:45:00.000Z"),
  description: "Join from My Studio",
  location: "Online",
  url: "https://shrutiturner.co.uk/dashboard/retreats/booking_123/live",
};
const field = (invite: string, name: string) =>
  invite
    .replace(/\r\n /g, "")
    .split("\r\n")
    .find((line) => line.startsWith(`${name}:`))
    ?.slice(name.length + 1);

describe("buildCalendarInvite", () => {
  it("writes the event in UTC", () => {
    const invite = buildCalendarInvite(event);
    expect(field(invite, "SUMMARY")).toBe("Online workshop");
    expect(field(invite, "DTSTART")).toBe("20260325T180000Z");
    expect(field(invite, "DTEND")).toBe("20260325T184500Z");
    expect(field(invite, "LOCATION")).toBe("Online");
    expect(field(invite, "URL")).toBe(event.url);
  });

  it("updates the same calendar entry when the event is added again", () => {
    const first = buildCalendarInvite(event);
    const moved = buildCalendarInvite({ ...event, updatedAt: new Date("2026-03-02") });
    expect(field(first, "UID")).toBe("event-date_1@shrutiturner.co.uk");
    expect(field(moved, "UID")).toBe(field(first, "UID"));
    expect(Number(field(moved, "SEQUENCE"))).toBeGreaterThan(Number(field(first, "SEQUENCE")));
  });

  it("escapes text and keeps every line within the length calendars accept", () => {
    const invite = buildCalendarInvite({
      ...event,
      eventName: "Rest, reset; breathe",
      location: `Meadow House\n${"Café Lane, ".repeat(12)}Powys`,
    });
    expect(field(invite, "SUMMARY")).toBe("Rest\\, reset\\; breathe");
    expect(field(invite, "LOCATION")).toBe(`Meadow House\\n${"Café Lane\\, ".repeat(12)}Powys`);
    for (const line of invite.split("\r\n"))
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });
});
