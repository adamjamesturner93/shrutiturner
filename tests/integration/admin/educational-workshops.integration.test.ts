import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { getCurrentPolicyVersions } from "@/lib/legal/policy-service";
import { createEventDraft, duplicateEducationalWorkshop } from "@/lib/retreats/creation-service";
import { updateEducationalSettings } from "@/lib/retreats/educational-service";
import { createRetreatFormat, updateRetreatFormat } from "@/lib/retreats/format-service";
import {
  getRetreatLiveLandingState,
  getRetreatParticipantTokenContext,
} from "@/lib/retreats/live-service";
import {
  createAdminRetreatDate,
  isLapsedRetreatPlaceFree,
  updateAdminRetreatTicketPrices,
} from "@/lib/retreats/service";

const daily = vi.hoisted(() => ({ resizeSessionRoom: vi.fn(async () => {}) }));
vi.mock("@/lib/daily/service", async (original) => ({
  ...(await original<typeof import("@/lib/daily/service")>()),
  ...daily,
}));

vi.mock("@/lib/content", async (original) => ({
  ...(await original<typeof import("@/lib/content")>()),
  getRetreatTemplates: vi.fn(async () => []),
  getRetreatVenues: vi.fn(async () => []),
}));

const prefix = `integration-educational-${randomUUID()}`;
const educationalFormat = `${prefix}-educational`;
const ordinaryFormat = `${prefix}-ordinary`;
let actor = "";

const defaults = {
  durationMinutes: 120,
  capacity: 100,
  pricePence: 2500,
  isRecorded: true,
  replayAccessDurationDays: 30,
};
const educational = {
  includesExercise: false,
  recordingAutoStart: true,
  attendeesMayUnmute: false,
  captionsEnabled: true,
  qaEnabled: true,
  reservedPlaces: 4,
  peoplePerPage: 12,
};
const settings = {
  ...educational,
  capacity: 100,
  isRecorded: true,
  replayAccessDurationDays: 30,
  chatEnabled: true,
};

async function createEvent(formatPresetId = educationalFormat, extra = {}) {
  const { id } = await createEventDraft(actor, {
    requestKey: randomUUID(),
    formatPresetId,
    content: { title: `${prefix}-${randomUUID()}` },
    startsAt: "2099-04-05T09:00:00.000Z",
    ...extra,
  });
  return db.retreatDate.findUniqueOrThrow({ where: { id }, include: { roomOptions: true } });
}

async function book(retreatDateId: string, roomOptionId: string, attendeeUserId?: string) {
  return db.retreatBooking.create({
    data: {
      retreatDateId,
      roomOptionId,
      attendeeUserId,
      purchaserUserId: attendeeUserId,
      purchaserFirstName: "Asha",
      purchaserLastName: "Khan",
      purchaserEmail: `${prefix}@example.com`,
      attendeeFirstName: "Asha",
      attendeeLastName: "Khan",
      attendeeEmail: `${prefix}@example.com`,
      phone: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      totalPricePence: 2500,
      depositAmountPence: 2500,
      balanceAmountPence: 0,
      paymentStatus: "paid_in_full",
      bookingStatus: "paid_in_full",
    },
  });
}

const setRoomSize = (verifiedRoomSize: number) =>
  db.platformSetting.upsert({
    where: { id: "default" },
    create: { id: "default", verifiedRoomSize },
    update: { verifiedRoomSize },
  });
const save = (retreatDateId: string, change = {}) =>
  updateEducationalSettings({
    retreatDateId,
    actorUserId: actor,
    settings: { ...settings, ...change },
  });

describe("educational workshops", () => {
  beforeAll(async () => {
    actor = (
      await db.user.create({ data: { email: `${prefix}-admin@example.com`, role: "admin" } })
    ).id;
    await db.retreatFormatPreset.createMany({
      data: [
        { id: educationalFormat, operationalDefaultsJson: { ...defaults, educational } },
        { id: ordinaryFormat, operationalDefaultsJson: defaults },
      ].map((format) => ({
        ...format,
        name: format.id,
        eventKind: "online_workshop" as const,
        starterContentJson: { title: "Workshop" },
      })),
    });
  });
  afterEach(async () => {
    daily.resizeSessionRoom.mockReset().mockResolvedValue(undefined);
    await setRoomSize(200);
  });
  afterAll(async () => {
    const formats = { formatPresetId: { in: [educationalFormat, ordinaryFormat] } };
    await db.adminEventCreation.deleteMany({ where: { actorUserId: actor } });
    await db.retreatBooking.deleteMany({ where: { retreatDate: formats } });
    await db.retreatDate.deleteMany({ where: formats });
    await db.retreatExperience.deleteMany({ where: formats });
    await db.retreatFormatPreset.deleteMany({ where: { name: { startsWith: prefix } } });
    await db.adminActionLog.deleteMany({ where: { actorUserId: actor } });
    await db.user.deleteMany({ where: { email: { startsWith: prefix } } });
  });

  it("switches the features on only for events from the educational format", async () => {
    expect(await createEvent()).toMatchObject({
      educationalFeatures: true,
      requiresOfferingClearance: false,
      isRecorded: true,
      recordingAutoStart: true,
      attendeesMayUnmute: false,
      captionsEnabled: true,
      qaEnabled: true,
      reservedPlaces: 4,
      peoplePerPage: 12,
    });
    expect(await createEvent(ordinaryFormat)).toMatchObject({
      educationalFeatures: false,
      requiresOfferingClearance: true,
      recordingAutoStart: false,
      attendeesMayUnmute: true,
      captionsEnabled: false,
      qaEnabled: false,
      peoplePerPage: null,
    });
  });

  it("uses what was chosen while creating it, and refuses that for other workshops", async () => {
    const workshopSettings = {
      ...educational,
      includesExercise: true,
      isRecorded: false,
      captionsEnabled: false,
      replayAccessDurationDays: 14,
      chatEnabled: false,
      reservedPlaces: 6,
    };
    expect(await createEvent(educationalFormat, { workshopSettings })).toMatchObject({
      educationalFeatures: true,
      requiresOfferingClearance: true,
      isRecorded: false,
      captionsEnabled: false,
      replayAccessDurationDays: 14,
      chatEnabled: false,
      reservedPlaces: 6,
    });
    await expect(createEvent(ordinaryFormat, { workshopSettings })).rejects.toThrow(
      "NOT_EDUCATIONAL_WORKSHOP"
    );
  });
  it("ships the format switched off, and no other format can gain its features", async () => {
    const shipped = await db.retreatFormatPreset.findUniqueOrThrow({
      where: { id: "format_educational_workshop" },
    });
    expect(shipped.active).toBe(false);
    const created = await createRetreatFormat({
      name: `${prefix}-sneaky`,
      eventKind: "online_workshop",
      starterContent: {},
      operationalDefaults: { ...defaults, educational },
    });
    expect(created.operationalDefaults.educational).toBeUndefined();
    const updated = await updateRetreatFormat({
      id: ordinaryFormat,
      revision: 1,
      operationalDefaults: { ...defaults, educational },
    });
    expect(updated?.operationalDefaults.educational).toBeUndefined();
    const kept = await updateRetreatFormat({
      id: educationalFormat,
      revision: 1,
      operationalDefaults: defaults,
    });
    expect(kept?.operationalDefaults.educational).toEqual(educational);
  });

  it("sells ticket 201 only when the room is verified as larger", async () => {
    await expect(createEvent(educationalFormat, { capacity: 197 })).rejects.toThrow(
      "INVALID_CAPACITY"
    );
    await setRoomSize(300);
    const event = await createEvent(educationalFormat, { capacity: 296 });
    expect(event.roomOptions[0].capacity).toBe(296);
    await expect(createEvent(educationalFormat, { capacity: 297 })).rejects.toThrow(
      "INVALID_CAPACITY"
    );
    // Other workshops keep the limit they have now.
    await expect(createEvent(ordinaryFormat, { capacity: 201 })).rejects.toThrow(
      "INVALID_CAPACITY"
    );
    expect((await createEvent(ordinaryFormat, { capacity: 200 })).capacity).toBe(200);
  });

  it("refuses settings changes and duplication for other workshops", async () => {
    const event = await createEvent(ordinaryFormat);
    await expect(save(event.id)).rejects.toThrow("NOT_EDUCATIONAL_WORKSHOP");
    await expect(
      duplicateEducationalWorkshop(actor, event.id, {
        requestKey: randomUUID(),
        startsAt: "2099-05-05T09:00:00.000Z",
      })
    ).rejects.toThrow("NOT_EDUCATIONAL_WORKSHOP");
  });

  it("changes tickets everywhere they are counted, but never below those booked", async () => {
    const event = await createEvent();
    const option = event.roomOptions[0];
    const placeFree = async (capacity: number) =>
      db.$transaction((tx) =>
        isLapsedRetreatPlaceFree(tx, {
          retreatDate: { id: event.id, capacity },
          guestCount: 1,
          roomOptionId: option.id,
          bookings: 1,
        })
      );
    await book(event.id, option.id);
    await book(event.id, option.id);
    await expect(save(event.id, { capacity: 1 })).rejects.toThrow("CAPACITY_BELOW_BOOKINGS");
    await expect(save(event.id, { capacity: 197 })).rejects.toThrow("CAPACITY_ABOVE_ROOM");
    await expect(save(event.id, { capacity: 196, reservedPlaces: 5 })).rejects.toThrow(
      "CAPACITY_ABOVE_ROOM"
    );
    await save(event.id, { capacity: 2 });
    expect(await placeFree(2)).toBe(false);
    const detail = await save(event.id, { capacity: 3 });
    expect(await placeFree(3)).toBe(true);
    expect(detail).toMatchObject({
      capacity: 3,
      roomOptions: [{ capacity: 3 }],
      inventoryPools: [{ totalQuantity: 3 }],
    });
  });

  it("keeps recording and replay promises once someone has booked", async () => {
    const recorded = await createEvent();
    await save(recorded.id, { isRecorded: false });
    await save(recorded.id, { isRecorded: true });
    await book(recorded.id, recorded.roomOptions[0].id);
    await expect(save(recorded.id, { isRecorded: false })).rejects.toThrow("REPLAY_PROMISED");
    await expect(save(recorded.id, { replayAccessDurationDays: 7 })).rejects.toThrow(
      "REPLAY_PROMISED"
    );
    await save(recorded.id, { replayAccessDurationDays: 60 });

    const unrecorded = await createEvent();
    await save(unrecorded.id, { isRecorded: false });
    await book(unrecorded.id, unrecorded.roomOptions[0].id);
    await expect(save(unrecorded.id)).rejects.toThrow("RECORDING_PROMISED_OFF");
  });

  it("resizes a prepared room, and sells nothing extra if Daily refuses", async () => {
    const event = await createEvent();
    await db.retreatDate.update({ where: { id: event.id }, data: { dailyRoomName: "room" } });
    await save(event.id, { capacity: 150 });
    expect(daily.resizeSessionRoom).toHaveBeenLastCalledWith("room", 154);
    daily.resizeSessionRoom.mockRejectedValueOnce(new Error("DAILY_RESIZE_ROOM_FAILED:500"));
    await expect(save(event.id, { capacity: 160 })).rejects.toThrow("DAILY_RESIZE_ROOM_FAILED");
    expect(await db.retreatDate.findUnique({ where: { id: event.id } })).toMatchObject({
      capacity: 150,
    });
    await save(event.id, { capacity: 50 });
    expect(daily.resizeSessionRoom).toHaveBeenLastCalledWith("room", 54);
  });

  it("duplicates settings and prices, but not bookings, rooms or recordings", async () => {
    const source = await createEvent();
    const option = source.roomOptions[0];
    const rate = await db.retreatRatePlan.findFirstOrThrow({ where: { roomOptionId: option.id } });
    await updateAdminRetreatTicketPrices(source.id, [{ id: rate.id, pricePence: 3000 }], {
      [option.id]: 5000,
    });
    await save(source.id, { captionsEnabled: false, peoplePerPage: 9, reservedPlaces: 6 });
    await db.retreatDate.update({
      where: { id: source.id },
      data: { dailyRoomName: "old-room", liveRoomState: "ended", replayAvailable: true },
    });
    await db.retreatDateInstructorAssignment.create({
      data: { retreatDateId: source.id, userId: actor },
    });
    await book(source.id, option.id);
    // The format may be retired later without stopping repeats.
    await db.retreatFormatPreset.update({
      where: { id: educationalFormat },
      data: { active: false },
    });
    const input = { requestKey: randomUUID(), startsAt: "2099-06-05T09:00:00.000Z" };
    try {
      const copies = await Promise.all([
        duplicateEducationalWorkshop(actor, source.id, input),
        duplicateEducationalWorkshop(actor, source.id, input),
      ]);
      expect(copies[0]).toEqual(copies[1]);
      const copy = await db.retreatDate.findUniqueOrThrow({
        where: { id: copies[0].id },
        include: {
          bookings: true,
          replayAssets: true,
          instructorAssignments: true,
          roomOptions: { include: { ratePlans: { orderBy: { guestCount: "asc" } } } },
        },
      });
      expect(copy).toMatchObject({
        status: "draft",
        experienceId: source.experienceId,
        educationalFeatures: true,
        requiresOfferingClearance: false,
        captionsEnabled: false,
        peoplePerPage: 9,
        reservedPlaces: 6,
        replayAccessDurationDays: 30,
        capacity: 100,
        dailyRoomName: null,
        liveRoomState: "unprepared",
        replayAvailable: false,
        bookings: [],
        replayAssets: [],
        instructorAssignments: [{ userId: actor }],
      });
      expect(copy.endsAt.toISOString()).toBe("2099-06-05T11:00:00.000Z");
      expect(copy.roomOptions[0].ratePlans.map((plan) => plan.totalPricePence)).toEqual([
        3000, 5000,
      ]);
    } finally {
      await db.retreatFormatPreset.update({
        where: { id: educationalFormat },
        data: { active: true },
      });
    }
    await expect(
      duplicateEducationalWorkshop(actor, source.id, {
        requestKey: randomUUID(),
        startsAt: "2020-06-05T09:00:00.000Z",
      })
    ).rejects.toThrow("START_MUST_BE_FUTURE");
  });

  it("copies the older way without giving an ordinary workshop new features", async () => {
    const source = await createEvent(ordinaryFormat);
    const { id } = await createAdminRetreatDate({
      copyFromDateId: source.id,
      experienceId: source.experienceId,
      retreatSlug: source.retreatSlug,
      title: source.retreatTitleSnapshot,
      location: "Online",
      retreatType: "online",
      startsAt: new Date("2099-07-05T09:00:00.000Z"),
      endsAt: new Date("2099-07-05T11:00:00.000Z"),
      capacity: 20,
      pricePence: 2500,
      paymentPolicy: "full_payment",
    });
    expect(await db.retreatDate.findUnique({ where: { id } })).toMatchObject({
      educationalFeatures: false,
      requiresOfferingClearance: true,
    });
  });

  it("asks for health information to join only when exercise is included", async () => {
    const attendee = await db.user.create({
      data: {
        email: `${prefix}-attendee@example.com`,
        firstName: "Asha",
        lastName: "Khan",
        emailVerified: new Date(),
      },
    });
    const missingFor = async (formatId: string) => {
      const event = await createEvent(formatId);
      await db.retreatDate.update({
        where: { id: event.id },
        data: {
          liveRoomState: "started",
          dailyRoomName: "room",
          dailyRoomUrl: "https://daily.example/room",
        },
      });
      const booking = await book(event.id, event.roomOptions[0].id, attendee.id);
      await db.retreatOnlineAccessEntitlement.create({
        data: {
          bookingId: booking.id,
          retreatDateId: event.id,
          userId: attendee.id,
          attendeeEmail: attendee.email!,
          accessType: "live_only",
          liveAccessEnabled: true,
        },
      });
      const state = await getRetreatLiveLandingState(booking.id, attendee.id);
      return { event, booking, state };
    };
    const ordinary = await missingFor(ordinaryFormat);
    expect(ordinary.state.setupMissing).toEqual(
      expect.arrayContaining(["date_of_birth", "health_waiver", "health_data"])
    );
    await expect(
      getRetreatParticipantTokenContext(ordinary.booking.id, attendee.id)
    ).rejects.toThrow("EXERCISE_CLEARANCE_REQUIRED");

    const talk = await missingFor(educationalFormat);
    expect(talk.state.setupMissing.filter((item) => item !== "terms")).toEqual([]);
    expect(talk.state).toMatchObject({ exerciseChecks: false, peoplePerPage: 12 });
    expect(talk.state.requiredAcceptances.every(({ type }) => type === "terms")).toBe(true);
    const [terms] = await getCurrentPolicyVersions(["terms"]);
    await db.acceptanceEvent.create({
      data: {
        userId: attendee.id,
        type: "terms",
        policyVersionId: terms.id,
        version: terms.version,
        acceptanceSurface: "integration",
      },
    });
    // The page and the room token must agree.
    expect(await getRetreatLiveLandingState(talk.booking.id, attendee.id)).toMatchObject({
      state: "live",
      registrationIncomplete: false,
    });
    await expect(
      getRetreatParticipantTokenContext(talk.booking.id, attendee.id)
    ).resolves.toMatchObject({ roomName: "room" });

    await save(talk.event.id, { includesExercise: true });
    expect(await getRetreatLiveLandingState(talk.booking.id, attendee.id)).toMatchObject({
      state: "registration_incomplete",
    });
    await expect(getRetreatParticipantTokenContext(talk.booking.id, attendee.id)).rejects.toThrow(
      "EXERCISE_CLEARANCE_REQUIRED"
    );
  });
});
