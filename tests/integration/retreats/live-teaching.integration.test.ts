import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { buildUserExportData, executePrivacyDeletion } from "@/lib/privacy/service";
import { updateEducationalSettings } from "@/lib/retreats/educational-service";
import {
  createRetreatChatMessage,
  getRetreatHostTokenContext,
  getRetreatParticipantTokenContext,
  startLiveCaptions,
  updateAttendeeMicrophones,
  updateRetreatDisplayMode,
  updateRetreatLiveLifecycle,
} from "@/lib/retreats/live-service";
import {
  addWorkshopHelper,
  listWorkshopHelpers,
  removeWorkshopHelper,
} from "@/lib/retreats/workshop-helpers";
import {
  addChatMessageToQuestions,
  askWorkshopQuestion,
  exportWorkshopQuestions,
  listWorkshopQuestions,
  updateWorkshopQuestion,
} from "@/lib/retreats/workshop-questions";

const daily = vi.hoisted(() => ({
  ejectRoomParticipant: vi.fn(async () => {}),
  listRoomParticipants: vi.fn(async () => ({ participants: [] as unknown[] })),
  resizeSessionRoom: vi.fn(async () => {}),
  startRoomCaptions: vi.fn(async () => {}),
  stopRoomCaptions: vi.fn(async () => {}),
  updateRoomPermissions: vi.fn(async () => ({})),
}));
vi.mock("@/lib/daily/service", async (original) => ({
  ...(await original<typeof import("@/lib/daily/service")>()),
  ...daily,
}));
vi.mock("@/lib/legal/acceptance-service", async (original) => ({
  ...(await original<typeof import("@/lib/legal/acceptance-service")>()),
  assertCurrentAcceptances: vi.fn(async () => []),
}));
vi.mock("@/lib/retreats/workshop-setup", () => ({
  getWorkshopSetupState: vi.fn(async () => ({ complete: true, missing: [] })),
}));
vi.mock("@/lib/retreats/offering-clearance", async (original) => ({
  ...(await original<typeof import("@/lib/retreats/offering-clearance")>()),
  assertEventExerciseClearance: vi.fn(async () => {}),
}));

const prefix = `integration-teaching-${randomUUID()}`;
const people = {} as Record<"admin" | "helper" | "asha" | "ben" | "stranger", string>;
const email = (name: string) => `${prefix}-${name}@example.com`;

async function createWorkshop(extra = {}) {
  const event = await db.retreatDate.create({
    data: {
      externalDateId: `${prefix}-${randomUUID()}`,
      retreatSlug: prefix,
      retreatTitleSnapshot: "Sleep and stress",
      retreatLocationSnapshot: "Online",
      retreatType: "online",
      eventKind: "online_workshop",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 60 * 60_000),
      capacity: 30,
      pricePence: 1000,
      depositAmountPence: 1000,
      status: "open",
      liveRoomState: "started",
      dailyRoomName: `${prefix}-${randomUUID()}`,
      dailyRoomUrl: "https://daily.example/room",
      onlineRoomSetupStatus: "ready",
      educationalFeatures: true,
      requiresOfferingClearance: false,
      captionsEnabled: true,
      qaEnabled: true,
      chatEnabled: true,
      attendeesMayUnmute: false,
      reservedPlaces: 3,
      ...extra,
    },
  });
  const bookings = {} as Record<"asha" | "ben", string>;
  for (const name of ["asha", "ben"] as const) {
    const booking = await db.retreatBooking.create({
      data: {
        retreatDateId: event.id,
        purchaserUserId: people[name],
        attendeeUserId: people[name],
        purchaserFirstName: name,
        purchaserLastName: "Khan",
        purchaserEmail: email(name),
        attendeeFirstName: name,
        attendeeLastName: "Khan",
        attendeeEmail: email(name),
        phone: "",
        emergencyContactName: "",
        emergencyContactPhone: "",
        totalPricePence: 1000,
        depositAmountPence: 1000,
        balanceAmountPence: 0,
        paymentStatus: "paid_in_full",
        bookingStatus: "paid_in_full",
        onlineAccessEntitlements: {
          create: {
            retreatDateId: event.id,
            userId: people[name],
            attendeeEmail: email(name),
            accessType: "live_and_replay",
            liveAccessEnabled: true,
          },
        },
      },
    });
    bookings[name] = booking.id;
  }
  return { id: event.id, room: event.dailyRoomName!, bookings };
}

describe("live teaching", () => {
  beforeAll(async () => {
    for (const name of ["admin", "helper", "asha", "ben", "stranger"] as const)
      people[name] = (
        await db.user.create({
          data: {
            email: email(name),
            firstName: name,
            role: name === "admin" ? "admin" : undefined,
            emailVerified: name === "stranger" ? null : new Date(),
          },
        })
      ).id;
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => {
    const events = { retreatDate: { externalDateId: { startsWith: prefix } } };
    await db.retreatBooking.deleteMany({ where: events });
    await db.retreatDate.deleteMany({ where: events.retreatDate });
    await db.adminActionLog.deleteMany({ where: { actorUserId: people.admin } });
    await db.user.deleteMany({ where: { email: { startsWith: prefix } } });
  });

  it("keeps questions private until a host shares an answer, and never says who asked", async () => {
    const { id } = await createWorkshop();
    const text = "I have asthma. Is this safe for me?";
    const asked = await askWorkshopQuestion({ retreatDateId: id, userId: people.asha, text });
    const seenBy = async (userId: string) => (await listWorkshopQuestions(id, userId)).questions;
    expect(await seenBy(people.asha)).toMatchObject([{ text, isMine: true, shared: false }]);
    expect(await seenBy(people.ben)).toEqual([]);
    expect(await seenBy(people.admin)).toMatchObject([{ text, asker: "asha" }]);
    await expect(listWorkshopQuestions(id, people.stranger)).rejects.toThrow();

    const change = (userId: string, value: unknown) =>
      updateWorkshopQuestion({ retreatDateId: id, questionId: asked.id, userId, change: value });
    await expect(change(people.asha, { shared: true })).rejects.toThrow("FORBIDDEN");
    await expect(change(people.admin, { shared: true })).rejects.toThrow("ANSWER_REQUIRED");

    await change(people.admin, { answer: "Yes, take breaks." });
    expect(await seenBy(people.ben)).toEqual([]);
    expect(await seenBy(people.asha)).toMatchObject([
      { answer: "Yes, take breaks.", status: "answered" },
    ]);

    await change(people.admin, { shared: true, sharedText: "Is this safe with asthma?" });
    const [shared] = await seenBy(people.ben);
    expect(shared).toMatchObject({ text: "Is this safe with asthma?", isMine: false });
    expect(JSON.stringify(shared)).not.toMatch(/asha|I have asthma/);

    await change(people.admin, { status: "dismissed" });
    expect(await seenBy(people.ben)).toEqual([]);
  });

  it("limits how fast someone can ask", async () => {
    const { id } = await createWorkshop();
    const ask = (userId: string) =>
      askWorkshopQuestion({ retreatDateId: id, userId, text: "Why?" });
    for (let count = 0; count < 5; count++) await ask(people.asha);
    await expect(ask(people.asha)).rejects.toThrow("RATE_LIMITED");
    await ask(people.ben);
  });

  it("adds a chat message once, and exports every question safely", async () => {
    const { id } = await createWorkshop();
    const message = await createRetreatChatMessage({
      retreatDateId: id,
      userId: people.ben,
      text: '=HYPERLINK("x")',
    });
    const add = (userId: string) =>
      addChatMessageToQuestions({ retreatDateId: id, userId, chatMessageId: message.id });
    await expect(add(people.asha)).rejects.toThrow("FORBIDDEN");
    await add(people.admin);
    await add(people.admin);
    expect(await db.workshopQuestion.count({ where: { retreatDateId: id } })).toBe(1);
    // A message from another workshop can't be reached.
    const other = await createWorkshop();
    await expect(
      addChatMessageToQuestions({
        retreatDateId: other.id,
        userId: people.admin,
        chatMessageId: message.id,
      })
    ).rejects.toThrow("NOT_FOUND");

    await updateRetreatLiveLifecycle({ retreatDateId: id, userId: people.admin, action: "end" });
    await expect(
      askWorkshopQuestion({ retreatDateId: id, userId: people.ben, text: "Late?" })
    ).rejects.toThrow("ROOM_CLOSED");
    const { csv } = await exportWorkshopQuestions(id);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"Unanswered"');
    expect(csv).toContain(email("ben"));
    expect(daily.stopRoomCaptions).toHaveBeenCalledOnce();
  });

  it("keeps attendees unable to unmute after rejoining or a change of view", async () => {
    const { id, room, bookings } = await createWorkshop();
    daily.listRoomParticipants.mockResolvedValue({
      participants: [
        { userId: people.asha, sessionId: "asha-session" },
        { userId: people.admin, sessionId: "admin-session" },
      ],
    });
    const joining = () => getRetreatParticipantTokenContext(bookings.asha, people.asha);
    const setMics = (userId: string, attendeesMayUnmute: boolean) =>
      updateAttendeeMicrophones({ retreatDateId: id, userId, attendeesMayUnmute });

    expect(await joining()).toMatchObject({
      defaultMicMuted: true,
      teaching: { attendeesMayUnmute: false },
    });
    expect(await getRetreatHostTokenContext(id, people.admin)).toMatchObject({
      defaultMicMuted: true,
    });
    await expect(setMics(people.asha, true)).rejects.toThrow("FORBIDDEN");

    expect(await setMics(people.admin, true)).toMatchObject({ dailySyncStatus: "synced" });
    expect(await joining()).toMatchObject({ teaching: { attendeesMayUnmute: true } });
    await setMics(people.admin, false);
    await updateRetreatDisplayMode({ retreatDateId: id, userId: people.admin, mode: "gallery" });
    expect(await joining()).toMatchObject({ teaching: { attendeesMayUnmute: false } });
    const sent = daily.updateRoomPermissions.mock.calls as unknown as [
      { roomName: string; data: Record<string, { canSend: string[] }> },
    ][];
    expect(sent.map(([{ data }]) => Object.keys(data))).toEqual(Array(3).fill(["asha-session"]));
    expect(sent.map(([{ data }]) => data["asha-session"].canSend)).toEqual([
      ["video", "audio"],
      ["video"],
      ["video"],
    ]);
    expect(sent[0][0].roomName).toBe(room);
  });

  it("limits helpers to reserved places, and takes a removed helper out of the room", async () => {
    const { id, room } = await createWorkshop({ reservedPlaces: 2 });
    const add = (address: string) =>
      addWorkshopHelper({ retreatDateId: id, actorUserId: people.admin, email: address });
    await expect(add(email("stranger"))).rejects.toThrow("NO_ACCOUNT");
    await expect(add("")).rejects.toThrow("NO_ACCOUNT");
    await add(email("helper").toUpperCase());
    await add(email("helper"));
    expect(await listWorkshopHelpers(id)).toHaveLength(1);
    await expect(add(email("ben"))).rejects.toThrow("NO_RESERVED_PLACE");
    await expect(
      updateEducationalSettings({
        retreatDateId: id,
        actorUserId: people.admin,
        settings: {
          capacity: 30,
          isRecorded: false,
          replayAccessDurationDays: 30,
          chatEnabled: true,
          includesExercise: false,
          recordingAutoStart: false,
          attendeesMayUnmute: false,
          captionsEnabled: true,
          qaEnabled: true,
          reservedPlaces: 1,
          peoplePerPage: null,
        },
      })
    ).rejects.toThrow("RESERVED_BELOW_HELPERS");

    // A helper changing the view does not take over from the presenter.
    const setPresenter = (userId: string, focusedPresenterUserId?: string) =>
      updateRetreatDisplayMode({
        retreatDateId: id,
        userId,
        mode: "presenter",
        focusedPresenterUserId,
      });
    const presenter = async () =>
      (await db.retreatDate.findUniqueOrThrow({ where: { id } })).focusedPresenterUserId;
    await setPresenter(people.admin);
    await setPresenter(people.helper);
    expect(await presenter()).toBe(people.admin);
    await expect(setPresenter(people.admin, people.asha)).rejects.toThrow("FORBIDDEN");
    await setPresenter(people.admin, people.helper);
    expect(await presenter()).toBe(people.helper);

    daily.listRoomParticipants.mockResolvedValue({
      participants: [
        { userId: people.helper, sessionId: "helper-session" },
        { userId: people.asha, sessionId: "asha-session" },
      ],
    });
    await removeWorkshopHelper({
      retreatDateId: id,
      actorUserId: people.admin,
      userId: people.helper,
    });
    expect(daily.ejectRoomParticipant.mock.calls).toEqual([[room, "helper-session"]]);
    expect(await presenter()).toBeNull();
    await expect(getRetreatHostTokenContext(id, people.helper)).rejects.toThrow();
  });

  it("includes questions in a person's data, and deletes them with the account", async () => {
    const { id } = await createWorkshop();
    const leaver = await db.user.create({
      data: { email: email("leaver"), emailVerified: new Date() },
    });
    await db.workshopQuestion.createMany({
      data: [
        { retreatDateId: id, askerUserId: leaver.id, text: "I have asthma." },
        { retreatDateId: id, askerUserId: people.ben, text: "Mine stays." },
      ],
    });
    const exported = await buildUserExportData(leaver.id);
    expect(exported.workshopQuestions).toMatchObject([{ text: "I have asthma." }]);
    await executePrivacyDeletion(people.admin, leaver.id);
    expect(
      await db.workshopQuestion.findMany({ where: { retreatDateId: id }, select: { text: true } })
    ).toEqual([{ text: "Mine stays." }]);
    await db.privacyRequest.deleteMany({ where: { userId: leaver.id } });
    await db.user.delete({ where: { id: leaver.id } });
  });

  it("refuses all of it for an existing workshop", async () => {
    const { id, bookings } = await createWorkshop({ educationalFeatures: false });
    const by = { retreatDateId: id, userId: people.admin };
    await expect(updateAttendeeMicrophones({ ...by, attendeesMayUnmute: false })).rejects.toThrow(
      "NOT_EDUCATIONAL_WORKSHOP"
    );
    await expect(startLiveCaptions(id, people.admin)).rejects.toThrow("NOT_EDUCATIONAL_WORKSHOP");
    await expect(listWorkshopQuestions(id, people.admin)).rejects.toThrow(
      "NOT_EDUCATIONAL_WORKSHOP"
    );
    await expect(askWorkshopQuestion({ ...by, text: "Hi" })).rejects.toThrow("QUESTIONS_DISABLED");
    await expect(exportWorkshopQuestions(id)).rejects.toThrow("NOT_FOUND");
    await expect(
      addWorkshopHelper({
        retreatDateId: id,
        actorUserId: people.admin,
        email: email("helper"),
      })
    ).rejects.toThrow("NOT_FOUND");
    expect(await getRetreatParticipantTokenContext(bookings.asha, people.asha)).toMatchObject({
      teaching: null,
    });
    expect(await getRetreatHostTokenContext(id, people.admin)).toMatchObject({
      defaultMicMuted: false,
    });
    await updateRetreatLiveLifecycle({ ...by, action: "end" });
    expect(daily.stopRoomCaptions).not.toHaveBeenCalled();
  });
});
