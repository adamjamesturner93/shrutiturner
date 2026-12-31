import { randomUUID } from "node:crypto";
import type { RetreatEventKind } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const { email } = vi.hoisted(() => ({ email: vi.fn() }));
vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: email,
  getNotificationInbox: () => "coach@example.test",
}));
vi.mock("@/lib/legal/acceptance-service", async (original) => ({
  ...(await original<object>()),
  recordAcknowledgedAcceptances: async () => [],
}));
import { getEventAdminTodos } from "@/lib/admin/event-todos";
import { processBalanceReminders, processSetupReminders } from "@/lib/retreats/event-email-jobs";
import { continueEventMessage, createEventMessage } from "@/lib/retreats/event-messages";
import { processRetreatLiveReminders } from "@/lib/retreats/live-jobs";
import { confirmEventHealth, reviewEventHealth } from "@/lib/retreats/offering-clearance";

if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL || "").hostname))
  throw new Error("Event email tests require local Postgres.");

const run = `event-emails-${randomUUID()}`;
const address = (name: string) => `${name}-${run}@example.test`;
// Far enough ahead that no seeded event is also due. The clocks go forward on 30 March 2098.
const START = new Date("2098-04-05T09:00:00Z");
const at = (iso: string) => vi.setSystemTime(new Date(iso));

async function event(eventKind: RetreatEventKind, data: Record<string, unknown> = {}) {
  const id = `${run}-${randomUUID()}`;
  return db.retreatDate.create({
    data: {
      externalDateId: id,
      retreatSlug: id,
      retreatTitleSnapshot: "Test event",
      retreatLocationSnapshot: "Meadow House",
      retreatType: eventKind === "online_workshop" ? "online" : "in_person",
      eventKind,
      startsAt: START,
      endsAt: new Date(START.getTime() + 2 * 3600000),
      capacity: 10,
      pricePence: 40000,
      depositAmountPence: 10000,
      status: "open",
      ...data,
    },
  });
}
async function book(retreatDateId: string, name: string, data: Record<string, unknown> = {}) {
  const user = await db.user.create({
    data: { email: address(name), firstName: name, emailVerified: new Date() },
  });
  const booking = await db.retreatBooking.create({
    data: {
      retreatDateId,
      purchaserFirstName: name,
      purchaserLastName: "Lee",
      purchaserEmail: user.email,
      purchaserUserId: user.id,
      attendeeFirstName: name,
      attendeeLastName: "Lee",
      attendeeEmail: user.email,
      attendeeUserId: user.id,
      phone: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      totalPricePence: 40000,
      depositAmountPence: 40000,
      balanceAmountPence: 0,
      bookingStatus: "paid_in_full",
      paymentStatus: "paid_in_full",
      bookedAt: new Date("2098-01-01"),
      createdAt: new Date("2098-01-01"),
      acceptedTermsVersion: "1",
      ...data,
      attendees: {
        create: {
          isPrimary: true,
          firstName: name,
          lastName: "Lee",
          displayName: `${name} Lee`,
          email: user.email,
          userId: user.id,
          status: "claimed",
          createdAt: new Date("2098-01-01"),
        },
      },
    },
  });
  return { user, booking };
}
const owing = {
  depositAmountPence: 10000,
  depositPaidPence: 10000,
  balanceAmountPence: 30000,
  bookingStatus: "balance_due",
  paymentStatus: "deposit_paid",
};
const sent = (template: string) =>
  email.mock.calls.map(([message]) => message).filter((item) => item.templateKey === template);
const recipients = () => email.mock.calls.map(([message]) => message.to).sort();

async function cleanUp() {
  const dates = { externalDateId: { startsWith: run } };
  await db.offeringClearance.deleteMany({ where: { user: { email: { contains: run } } } });
  await db.retreatBooking.deleteMany({ where: { retreatDate: dates } });
  await db.retreatDate.deleteMany({ where: dates });
  await db.adminActionLog.deleteMany({ where: { actor: { email: { contains: run } } } });
  await db.user.deleteMany({ where: { email: { contains: run } } });
}

describe("event emails", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2098-02-01T08:00:00Z") });
    vi.clearAllMocks();
    email.mockResolvedValue({ id: "sent", status: "sent" });
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await cleanUp();
  });
  afterAll(cleanUp);

  it.each<[RetreatEventKind, string, string]>([
    ["online_workshop", "2098-04-04T08:00:00Z", "tomorrow"],
    ["in_person_workshop", "2098-04-04T08:00:00Z", "tomorrow"],
    ["day_retreat", "2098-04-04T08:00:00Z", "tomorrow"],
    // Seven calendar days, across the hour lost when the clocks change.
    ["residential_retreat", "2098-03-29T08:00:00Z", "on 5 April"],
  ])("reminds a %s once, on the right day", async (kind, morning, label) => {
    const date = await event(kind, { requiresOfferingClearance: false });
    await book(date.id, "sam");
    at(new Date(Date.parse(morning) - 86400000).toISOString());
    await processRetreatLiveReminders();
    expect(email).not.toHaveBeenCalled();
    at(morning);
    await processRetreatLiveReminders();
    await processRetreatLiveReminders();
    expect(recipients()).toEqual([address("sam")]);
    const [message] = email.mock.calls[0];
    expect(message.subject).toBe(`Test event is coming up ${label}`);
    expect(message.textBody.includes("Where: Meadow House")).toBe(kind !== "online_workshop");
  });

  it("points someone at their health check in the reminder", async () => {
    const date = await event("online_workshop", { requiresOfferingClearance: true });
    const { booking } = await book(date.id, "sam");
    at("2098-04-04T08:00:00Z");
    await processRetreatLiveReminders();
    expect(email.mock.calls[0][0].textBody).toContain(
      `Finish your health check: ${process.env.NEXT_PUBLIC_APP_URL || ""}`.trim()
    );
    expect(email.mock.calls[0][0].textBody).toContain(`/events/${booking.id}/onboarding`);
  });

  it("nudges people who haven't finished setting up, once each", async () => {
    const date = await event("in_person_workshop");
    await book(date.id, "sam");
    at("2098-04-01T08:00:00Z");
    await processSetupReminders();
    expect(email).not.toHaveBeenCalled();
    at("2098-04-02T08:00:00Z");
    await processSetupReminders();
    at("2098-04-03T08:00:00Z");
    await processSetupReminders();
    expect(recipients()).toEqual([address("sam")]);
    expect(email.mock.calls[0][0].subject).toBe("Please finish getting ready: Test event");
  });

  it("chases a balance 14 and 3 days before, then once when overdue, telling the coach", async () => {
    const due = new Date("2098-03-10T12:00:00Z");
    const date = await event("day_retreat", { balanceDueAt: due });
    await book(date.id, "owing", { ...owing, balanceDueAt: due, balancePaymentUrlToken: run });
    await book(date.id, "paid");
    const days: [string, number][] = [
      ["2098-02-23", 0],
      ["2098-02-24", 1],
      ["2098-02-25", 1],
      ["2098-03-07", 2],
      ["2098-03-10", 2],
      ["2098-03-11", 4], // The person, and Shruti.
      ["2098-03-12", 4],
    ];
    for (const [day, total] of days) {
      at(`${day}T08:00:00Z`);
      await processBalanceReminders();
      expect(email, day).toHaveBeenCalledTimes(total);
    }
    expect(recipients().filter((to) => to === address("owing"))).toHaveLength(3);
    expect(sent("event-balance-overdue")[0].textBody).toContain("owing Lee: £300.00");
    expect((await getEventAdminTodos()).some((todo) => todo.href.includes(date.id))).toBe(true);
  });

  it("tries a balance reminder again after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const due = new Date("2098-03-10T12:00:00Z");
    const date = await event("day_retreat", { balanceDueAt: due });
    await book(date.id, "owing", { ...owing, balanceDueAt: due, balancePaymentUrlToken: run });
    at("2098-02-24T08:00:00Z");
    email.mockRejectedValueOnce(new Error("down"));
    expect((await processBalanceReminders()).failed).toBe(1);
    expect((await processBalanceReminders()).sent).toBe(1);
  });

  it("tells the coach about a health check, and the attendee about the decision", async () => {
    const date = await event("online_workshop", { requiresOfferingClearance: true });
    const coach = await db.user.create({ data: { email: address("coach"), role: "admin" } });
    const people = [await book(date.id, "asha"), await book(date.id, "ben")];
    for (const { user, booking } of people) {
      const health = await db.healthProfile.create({ data: { userId: user.id } });
      await confirmEventHealth(user.id, booking.id, {
        healthConfirmed: true,
        healthRevision: health.lastUpdatedAt.toISOString(),
        agreementVersion: "1",
        acceptances: [],
      });
    }
    expect(sent("event-clearance-ready")).toHaveLength(2);
    const waiting = await db.offeringClearance.findMany({
      where: { offeringKey: `event:${date.id}` },
    });
    const review = (status: string, rows = waiting) =>
      reviewEventHealth(coach.id, date.id, {
        entries: rows.map((row) => ({ id: row.id, healthRevision: row.healthRevision })),
        status,
        considerations: "Private: old knee injury",
      });
    const results = await review("cleared");
    expect(results.every((result) => result.cleared)).toBe(true);
    expect(
      sent("event-clearance-decision")
        .map(({ to }) => to)
        .sort()
    ).toEqual([address("asha"), address("ben")]);
    // Saving the same decision again is not news.
    await review("cleared", waiting.slice(0, 1));
    expect(sent("event-clearance-decision")).toHaveLength(2);
    await review("not_cleared", waiting.slice(0, 1));
    expect(sent("event-clearance-decision")).toHaveLength(3);
    expect(JSON.stringify(sent("event-clearance-decision"))).not.toContain("knee");
  });

  it("messages everyone once, and finishes after an interruption", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const date = await event("day_retreat");
    await book(date.id, "asha");
    await book(date.id, "ben");
    await book(date.id, "gone", { bookingStatus: "cancelled" });
    const coach = await db.user.create({ data: { email: address("coach"), role: "admin" } });
    const input = {
      retreatDateId: date.id,
      actorUserId: coach.id,
      subject: "Hi",
      body: "Bring a mat",
    };
    const message = await createEventMessage(input);
    await expect(createEventMessage(input)).rejects.toThrow("MESSAGE_ALREADY_SENT");
    email.mockRejectedValueOnce(new Error("down"));
    expect(await continueEventMessage(message.id)).toEqual({ sent: 1, remaining: 1 });
    expect(await continueEventMessage(message.id)).toEqual({ sent: 2, remaining: 0 });
    await continueEventMessage(message.id);
    expect(email).toHaveBeenCalledTimes(3);
    expect(new Set(recipients())).toEqual(new Set([address("asha"), address("ben")]));
  });
});
