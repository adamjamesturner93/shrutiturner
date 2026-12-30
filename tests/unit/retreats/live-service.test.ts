import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const assertEventExerciseClearanceMock = vi.fn();
vi.mock("@/lib/retreats/offering-clearance", () => ({
  assertEventExerciseClearance: assertEventExerciseClearanceMock,
}));

const findReplayMock = vi.fn();
const findBookingMock = vi.fn();
const findRetreatDateMock = vi.fn();
const updateRetreatDateMock = vi.fn();
const findUserOrThrowMock = vi.fn();
const canManageRetreatDateMock = vi.fn();
const setUpRetreatOnlineRoomMock = vi.fn();
const assertCurrentAcceptancesMock = vi.fn();
const findRetreatAttendancesMock = vi.fn();
const updateRoomPermissionsMock = vi.fn();
const listRoomParticipantsMock = vi.fn();
const findEntitlementsMock = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    replayAsset: { findFirst: findReplayMock },
    retreatBooking: { findFirst: findBookingMock },
    retreatDate: { findUnique: findRetreatDateMock, update: updateRetreatDateMock },
    retreatOnlineAccessEntitlement: { findMany: findEntitlementsMock },
    retreatLiveAttendance: { findMany: findRetreatAttendancesMock },
    user: { findUniqueOrThrow: findUserOrThrowMock },
  },
}));

vi.mock("@/lib/authz/access", () => ({
  canManageRetreatDate: canManageRetreatDateMock,
}));

vi.mock("@/lib/retreats/service", () => ({
  setUpRetreatOnlineRoom: setUpRetreatOnlineRoomMock,
}));

vi.mock("@/lib/retreats/workshop-setup", () => ({
  getWorkshopSetupState: vi.fn(async () => ({ complete: true, missing: [] })),
}));

vi.mock("@/lib/legal/acceptance-service", () => ({
  assertCurrentAcceptances: assertCurrentAcceptancesMock,
  getPhysicalServiceAcceptanceRequirements: vi.fn(() => []),
  getAcceptanceRequirementStates: vi.fn(() => []),
}));

vi.mock("@/lib/daily/service", () => ({
  updateRoomPermissions: updateRoomPermissionsMock,
  listRoomParticipants: listRoomParticipantsMock,
}));

const service = await import("@/lib/retreats/live-service");

function booking(roomState: "unprepared" | "prepared" | "started" = "started") {
  return {
    id: "booking_1",
    retreatDateId: "retreat_1",
    attendeeFirstName: "Asha",
    attendeeLastName: "Khan",
    paymentStatus: "paid_in_full",
    bookingStatus: "paid_in_full",
    onlineAccessEntitlements: [
      {
        liveAccessEnabled: true,
        liveAccessStartsAt: new Date(Date.now() - 60_000),
        liveAccessEndsAt: new Date(Date.now() + 60_000),
      },
    ],
    retreatDate: {
      id: "retreat_1",
      retreatType: "online",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 60_000),
      liveRoomState: roomState,
      dailyRoomName: roomState !== "unprepared" ? "room_1" : null,
      dailyRoomUrl: roomState !== "unprepared" ? "https://daily.example/room_1" : null,
      liveDisplayMode: "gallery",
      liveDisplayVersion: 1,
      focusedPresenterUserId: null,
      chatEnabled: true,
      liveChatDisabledAt: null,
      participantMicDefaultMuted: true,
      participantCameraDefaultOff: false,
      isRecorded: true,
      status: "open",
    },
  };
}

describe("retreat live access boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertEventExerciseClearanceMock.mockResolvedValue(undefined);
    assertCurrentAcceptancesMock.mockResolvedValue([]);
    findRetreatAttendancesMock.mockResolvedValue([]);
    updateRoomPermissionsMock.mockResolvedValue({});
    listRoomParticipantsMock.mockRejectedValue(new Error("DAILY_ROOM_PRESENCE_FAILED"));
    findEntitlementsMock.mockResolvedValue([]);
    findUserOrThrowMock.mockResolvedValue({
      firstName: "Asha",
      lastName: "Khan",
      name: null,
      email: "asha@example.com",
    });
  });

  it("denies an uncleared participant before creating a token", async () => {
    findBookingMock.mockResolvedValue(booking());
    assertEventExerciseClearanceMock.mockRejectedValueOnce(
      new Error("EXERCISE_CLEARANCE_REQUIRED")
    );
    await expect(service.getRetreatParticipantTokenContext("booking_1", "user_1")).rejects.toThrow(
      "EXERCISE_CLEARANCE_REQUIRED"
    );
    expect(setUpRetreatOnlineRoomMock).not.toHaveBeenCalled();
  });

  it("never provisions a room from an attendee token request", async () => {
    findBookingMock.mockResolvedValue(booking("unprepared"));
    await expect(service.getRetreatParticipantTokenContext("booking_1", "user_1")).rejects.toThrow(
      "ROOM_NOT_READY"
    );
    expect(setUpRetreatOnlineRoomMock).not.toHaveBeenCalled();
  });

  it("keeps prepared-room attendees waiting until the host starts", async () => {
    findBookingMock.mockResolvedValue(booking("prepared"));
    await expect(service.getRetreatParticipantTokenContext("booking_1", "user_1")).rejects.toThrow(
      "ROOM_NOT_READY"
    );
  });

  it("returns restricted attendee capabilities for a started room", async () => {
    findBookingMock.mockResolvedValue(booking());
    const result = await service.getRetreatParticipantTokenContext("booking_1", "user_1");
    expect(result).toMatchObject({
      participantRole: "attendee",
      canRecord: false,
      canModerate: false,
      canPublishReplay: false,
      roomState: "started",
    });
  });

  it("limits presenter mode attendees to instructor video while preserving room audio", () => {
    expect(
      service.buildRetreatParticipantPermissions({
        mode: "presenter",
        focusedPresenterUserId: "host_1",
      })
    ).toEqual({
      hasPresence: true,
      canSend: ["video", "audio"],
      canReceive: {
        base: {
          audio: true,
          video: false,
          screenVideo: false,
          screenAudio: false,
          customVideo: { "*": false },
          customAudio: { "*": false },
        },
        byUserId: { host_1: true },
      },
      canAdmin: false,
    });
  });

  it("allows an assigned host to use the provisioning fallback", async () => {
    canManageRetreatDateMock.mockResolvedValue(true);
    findRetreatDateMock.mockResolvedValue({
      ...booking("unprepared").retreatDate,
      id: "retreat_1",
      startsAt: new Date(),
      timezone: "Europe/London",
      capacity: 12,
    });
    setUpRetreatOnlineRoomMock.mockResolvedValue({
      ...booking().retreatDate,
      id: "retreat_1",
      startsAt: new Date(),
      timezone: "Europe/London",
      capacity: 12,
    });
    findUserOrThrowMock.mockResolvedValue({
      firstName: "Host",
      lastName: "One",
      name: null,
      email: "host@example.com",
      role: "instructor",
    });
    const result = await service.getRetreatHostTokenContext("retreat_1", "host_1");
    expect(setUpRetreatOnlineRoomMock).toHaveBeenCalledWith("retreat_1");
    expect(result).toMatchObject({ participantRole: "host", canModerate: true });
  });

  it("persists presenter view when a host turns community mode off", async () => {
    canManageRetreatDateMock.mockResolvedValue(true);
    findRetreatDateMock.mockResolvedValue({
      ...booking().retreatDate,
      startsAt: new Date(),
      timezone: "Europe/London",
      capacity: 12,
    });
    updateRetreatDateMock.mockResolvedValue({
      ...booking().retreatDate,
      liveDisplayMode: "presenter",
      liveDisplayVersion: 2,
      focusedPresenterUserId: "host_1",
    });

    const result = await service.updateRetreatDisplayMode({
      retreatDateId: "retreat_1",
      userId: "host_1",
      mode: "presenter",
    });

    expect(updateRetreatDateMock).toHaveBeenCalledWith({
      where: { id: "retreat_1" },
      data: {
        liveDisplayMode: "presenter",
        focusedPresenterUserId: "host_1",
        liveDisplayVersion: { increment: 1 },
      },
    });
    expect(result).toMatchObject({
      retreatDate: {
        liveDisplayMode: "presenter",
        focusedPresenterUserId: "host_1",
      },
      dailySyncStatus: "skipped",
    });
  });

  it("updates active attendee permissions when the host changes visibility mode", async () => {
    canManageRetreatDateMock.mockResolvedValue(true);
    findRetreatDateMock.mockResolvedValue({
      ...booking().retreatDate,
      startsAt: new Date(),
      timezone: "Europe/London",
      capacity: 12,
    });
    updateRetreatDateMock.mockResolvedValue({
      ...booking().retreatDate,
      liveDisplayMode: "presenter",
      liveDisplayVersion: 2,
      focusedPresenterUserId: "host_1",
    });
    findRetreatAttendancesMock.mockResolvedValue([
      { dailySessionId: "daily_attendee_1" },
      { dailySessionId: "daily_attendee_2" },
    ]);

    const result = await service.updateRetreatDisplayMode({
      retreatDateId: "retreat_1",
      userId: "host_1",
      mode: "presenter",
    });

    expect(updateRoomPermissionsMock).toHaveBeenCalledWith({
      roomName: "room_1",
      data: {
        daily_attendee_1: expect.objectContaining({
          canReceive: {
            base: {
              audio: true,
              video: false,
              screenVideo: false,
              screenAudio: false,
              customVideo: { "*": false },
              customAudio: { "*": false },
            },
            byUserId: { host_1: true },
          },
        }),
        daily_attendee_2: expect.objectContaining({
          canReceive: {
            base: {
              audio: true,
              video: false,
              screenVideo: false,
              screenAudio: false,
              customVideo: { "*": false },
              customAudio: { "*": false },
            },
            byUserId: { host_1: true },
          },
        }),
      },
    });
    expect(result.dailySyncStatus).toBe("synced");
  });
});

describe("who a view change reaches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canManageRetreatDateMock.mockImplementation(async (userId: string) =>
      userId.startsWith("host")
    );
    findRetreatDateMock.mockResolvedValue(booking().retreatDate);
    updateRetreatDateMock.mockResolvedValue(booking().retreatDate);
    updateRoomPermissionsMock.mockResolvedValue({});
  });
  const change = () =>
    service.updateRetreatDisplayMode({
      retreatDateId: "retreat_1",
      userId: "host_1",
      mode: "presenter",
    });

  it("uses who Daily says is present, skipping stale sessions and hosts", async () => {
    findRetreatAttendancesMock.mockResolvedValue([{ dailySessionId: "closed_tab" }]);
    findEntitlementsMock.mockResolvedValue([{ userId: "guest" }]);
    const participants = [
      { sessionId: "guest_session", userId: "guest" },
      { sessionId: "host_session", userId: "host_1" },
    ];
    listRoomParticipantsMock.mockResolvedValue({ participants, complete: true });
    await change();
    expect(Object.keys(updateRoomPermissionsMock.mock.calls[0][0].data)).toEqual(["guest_session"]);

    // If Daily lists only some people, recorded sessions fill the gap.
    listRoomParticipantsMock.mockResolvedValue({ participants, complete: false });
    await change();
    expect(Object.keys(updateRoomPermissionsMock.mock.calls[1][0].data)).toEqual([
      "guest_session",
      "closed_tab",
    ]);
  });

  it("splits large rooms into batches", async () => {
    const people = Array.from({ length: 150 }, (_, index) => `guest_${index}`);
    findRetreatAttendancesMock.mockResolvedValue([]);
    findEntitlementsMock.mockResolvedValue(people.map((userId) => ({ userId })));
    listRoomParticipantsMock.mockResolvedValue({
      participants: people.map((userId) => ({ sessionId: `s_${userId}`, userId })),
      complete: true,
    });
    await change();
    expect(
      updateRoomPermissionsMock.mock.calls.map(([call]) => Object.keys(call.data).length)
    ).toEqual([100, 50]);
  });
});

describe("participant landing expiry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-30T07:00:00Z"));
    findReplayMock.mockResolvedValue(null);
  });
  afterEach(() => vi.useRealTimers());
  it.each(["prepared", "started"])(
    "shows ended for an expired %s room even if staff never ended it",
    async (roomState) => {
      const row = booking();
      findBookingMock.mockResolvedValue({
        ...row,
        retreatDate: {
          ...row.retreatDate,
          liveRoomState: roomState,
          endsAt: new Date(Date.now() - 3600000),
        },
      });
      expect((await service.getRetreatLiveLandingState("booking_1", "user_1")).state).toBe("ended");
    }
  );
  it("keeps a running retreat open at the scheduled finish with an hour to rejoin", async () => {
    const row = booking("started");
    row.retreatDate.endsAt = new Date();
    row.onlineAccessEntitlements[0].liveAccessEndsAt = new Date(Date.now() + 7200000);
    findBookingMock.mockResolvedValue(row);
    expect(await service.getRetreatLiveLandingState("booking_1", "user_1")).toMatchObject({
      state: "live",
      joinClosesAt: new Date(Date.now() + 3600000).toISOString(),
    });
  });
  it("shows ended when entitlement expires before the scheduled finish", async () => {
    const row = booking();
    row.onlineAccessEntitlements[0].liveAccessEndsAt = new Date();
    findBookingMock.mockResolvedValue(row);
    expect((await service.getRetreatLiveLandingState("booking_1", "user_1")).state).toBe("ended");
  });
  it("offers only an entitled published replay after expiry", async () => {
    const row = booking();
    row.retreatDate.endsAt = new Date(Date.now() - 3600000);
    findBookingMock.mockResolvedValue(row);
    findReplayMock.mockResolvedValue({ id: "replay-1" });
    expect((await service.getRetreatLiveLandingState("booking_1", "user_1")).state).toBe(
      "replay_available"
    );
    expect(findReplayMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          entitlements: { some: expect.objectContaining({ userId: "user_1", revokedAt: null }) },
        }),
      })
    );
  });
  it("keeps the lobby available immediately before expiry", async () => {
    const row = booking();
    row.retreatDate.liveRoomState = "prepared";
    row.retreatDate.endsAt = new Date(Date.now() - 3600000 + 1);
    findBookingMock.mockResolvedValue(row);
    expect((await service.getRetreatLiveLandingState("booking_1", "user_1")).state).toBe(
      "pre_join"
    );
  });
});
