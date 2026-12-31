import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RetreatBookingStatus } from "@prisma/client";
import { db } from "@/lib/db";

vi.mock("@/lib/legal/acceptance-service", () => ({
  getPhysicalServiceAcceptanceRequirements: () => [],
  getAcceptanceRequirementStates: async () => [],
  recordAcknowledgedAcceptances: async () => [],
}));
vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: vi.fn(),
  getNotificationInbox: () => "admin@example.test",
}));
import {
  confirmEventHealth,
  eventClearanceState,
  getEventOnboarding,
} from "@/lib/retreats/offering-clearance";

if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL || "").hostname))
  throw new Error("Clearance integration tests require local Postgres.");

const slug = `clearance-${randomUUID()}`;
const email = `${slug}@example.test`;
let userId: string;
let dateId: string;
let bookingId: string;
const revision = async () =>
  (await db.healthProfile.findUniqueOrThrow({ where: { userId } })).lastUpdatedAt.toISOString();
const confirm = async () =>
  confirmEventHealth(userId, bookingId, {
    healthConfirmed: true,
    healthRevision: await revision(),
    agreementVersion: "1",
    acceptances: [],
  });
const review = (status: "cleared" | "not_cleared" | "cleared_with_considerations") =>
  db.offeringClearance.updateMany({
    where: { userId },
    data: { status, reviewedAt: new Date(), reviewerId: "coach", considerations: "Use a chair" },
  });
const state = () => eventClearanceState(userId, dateId);

describe("event health clearance", () => {
  beforeAll(async () => {
    const user = await db.user.create({ data: { email, emailVerified: new Date() } });
    userId = user.id;
    const date = await db.retreatDate.create({
      data: {
        externalDateId: slug,
        retreatSlug: slug,
        retreatTitleSnapshot: "Test weekend",
        retreatLocationSnapshot: "Test",
        startsAt: new Date("2099-06-11"),
        endsAt: new Date("2099-06-13"),
        capacity: 5,
        pricePence: 40000,
        depositAmountPence: 10000,
        status: "open",
        eventKind: "residential_retreat",
      },
    });
    dateId = date.id;
    const booking = await db.retreatBooking.create({
      data: {
        retreatDateId: dateId,
        purchaserFirstName: "Sam",
        purchaserLastName: "Lee",
        purchaserEmail: email,
        attendeeFirstName: "Sam",
        attendeeLastName: "Lee",
        attendeeEmail: email,
        attendeeUserId: userId,
        phone: "",
        emergencyContactName: "",
        emergencyContactPhone: "",
        roomType: "private",
        totalPricePence: 40000,
        depositAmountPence: 10000,
        balanceAmountPence: 30000,
      },
    });
    bookingId = booking.id;
  });
  beforeEach(async () => {
    await db.offeringClearance.deleteMany({ where: { userId } });
    await db.healthProfile.deleteMany({ where: { userId } });
    await db.healthProfile.create({ data: { userId } });
    await db.retreatBooking.update({
      where: { id: bookingId },
      data: { bookingStatus: "balance_due", paymentStatus: "deposit_paid" },
    });
  });
  afterAll(async () => {
    await db.retreatBooking.deleteMany({ where: { retreatDateId: dateId } });
    await db.retreatDate.delete({ where: { id: dateId } });
    await db.user.delete({ where: { id: userId } });
  });

  it.each<[RetreatBookingStatus, boolean]>([
    ["deposit_paid", true],
    ["balance_due", true],
    ["paid_in_full", true],
    ["pending", false],
    ["cancelled", false],
  ])("opens the health check for a %s booking: %s", async (bookingStatus, allowed) => {
    await db.retreatBooking.update({ where: { id: bookingId }, data: { bookingStatus } });
    const page = getEventOnboarding(userId, bookingId);
    if (allowed) await expect(page).resolves.toMatchObject({ status: "pending_confirmation" });
    else await expect(page).rejects.toThrow("NOT_FOUND");
  });

  it.each(["cleared", "cleared_with_considerations", "not_cleared"] as const)(
    "keeps a %s decision when the same information is confirmed again",
    async (decision) => {
      await confirm();
      expect(await state()).toMatchObject({ status: "ready", canExercise: false });
      await review(decision);
      const { canExercise } = await state();
      expect(await confirm()).toMatchObject({
        status: decision,
        reviewerId: "coach",
        considerations: "Use a chair",
      });
      expect(await state()).toMatchObject({ status: decision, canExercise });
    }
  );

  it("asks for a new review when information changed or the coach asked for one", async () => {
    await confirm();
    await review("cleared");
    await db.healthProfile.update({ where: { userId }, data: { lastUpdatedAt: new Date() } });
    expect((await state()).canExercise).toBe(false);
    await confirm();
    expect(await state()).toMatchObject({ status: "ready", canExercise: false });

    await review("cleared");
    await db.healthProfile.update({ where: { userId }, data: { reviewRequestedAt: new Date() } });
    await confirm();
    expect(await state()).toMatchObject({ status: "ready", canExercise: false });
  });
});
