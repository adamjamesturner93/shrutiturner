import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { buildUserExportData, executePrivacyDeletion } from "@/lib/privacy/service";
import { cleanupExpiredReplayAssets } from "@/lib/replay/service";
import { purgeExpiredRetreatChat } from "@/lib/retreats/live-service";
import {
  addWorkshopFile,
  copyWorkshopFiles,
  getMemberFileLink,
  prepareUpload,
  removeWorkshopFile,
  updateWorkshopFile,
} from "@/lib/retreats/workshop-files";
import {
  handleWorkshopRecordingEvent,
  maintainWorkshopRecordings,
  startWorkshopRecording,
  stopWorkshopRecording,
} from "@/lib/retreats/workshop-recording";
import {
  changeReplay,
  exportReplayChat,
  getMemberReplay,
  getReplayReview,
  getWorkshopLibrary,
} from "@/lib/retreats/workshop-replay";

const daily = vi.hoisted(() => ({
  deleteRecording: vi.fn(async () => ({ deleted: true })),
  getRecordingLink: vi.fn(async (id: string) => `https://daily.example/${id}`),
  listRoomRecordings: vi.fn(async () => [] as unknown[]),
  startPresenterRecording: vi.fn(),
  stopRoomRecording: vi.fn(async () => ({})),
}));
const storage = vi.hoisted(() => ({
  isStorageConfigured: vi.fn(() => true),
  getStoredFileSize: vi.fn(async () => 1234 as number | null),
  getFileLink: vi.fn(
    async (file: { pathname: string }) => `https://files.example/${file.pathname}`
  ),
  deleteStoredFile: vi.fn(async () => {}),
}));
const email = vi.hoisted(() =>
  vi.fn(async (message: { subject: string; metadata?: Record<string, string> }) => message)
);
vi.mock("@/lib/daily/service", async (original) => ({
  ...(await original<typeof import("@/lib/daily/service")>()),
  ...daily,
}));
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  ...storage,
}));
vi.mock("@/lib/retreats/notification-service", () => ({ sendRetreatOperationalEmail: email }));

const DAY = 86_400_000;
const prefix = `integration-replay-${randomUUID()}`;
const people = {} as Record<"admin" | "asha" | "ben" | "stranger", string>;
const address = (name: string) => `${prefix}-${name}@example.com`;
const subjects = () => email.mock.calls.map(([message]) => message.subject);

async function createWorkshop(extra = {}) {
  const event = await db.retreatDate.create({
    data: {
      externalDateId: `${prefix}-${randomUUID()}`,
      retreatSlug: prefix,
      retreatTitleSnapshot: "Sleep and stress",
      retreatLocationSnapshot: "Online",
      retreatType: "online",
      eventKind: "online_workshop",
      startsAt: new Date(Date.now() - 3_600_000),
      endsAt: new Date(Date.now() + 3_600_000),
      capacity: 30,
      pricePence: 1000,
      depositAmountPence: 1000,
      status: "open",
      liveRoomState: "started",
      liveStartedAt: new Date(Date.now() - 3_600_000),
      dailyRoomName: `${prefix}-${randomUUID()}`,
      dailyRoomUrl: "https://daily.example/room",
      educationalFeatures: true,
      requiresOfferingClearance: false,
      isRecorded: true,
      recordingAutoStart: true,
      replayAccessDurationDays: 30,
      ...extra,
    },
  });
  const bookings = {} as Record<"asha" | "ben", string>;
  for (const name of ["asha", "ben"] as const)
    bookings[name] = (
      await db.retreatBooking.create({
        data: {
          retreatDateId: event.id,
          purchaserUserId: people[name],
          attendeeUserId: people[name],
          purchaserFirstName: name,
          purchaserLastName: "Khan",
          purchaserEmail: address(name),
          attendeeFirstName: name,
          attendeeLastName: "Khan",
          attendeeEmail: address(name),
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
              attendeeEmail: address(name),
              accessType: "live_and_replay",
              liveAccessEnabled: true,
            },
          },
        },
      })
    ).id;
  return { id: event.id, room: event.dailyRoomName!, bookings };
}
type Workshop = Awaited<ReturnType<typeof createWorkshop>>;

const change = (id: string, value: unknown) =>
  changeReplay({ retreatDateId: id, actorUserId: people.admin, change: value });
const start = (id: string, options = {}) =>
  startWorkshopRecording({ retreatDateId: id, automatic: false, lastAttempt: true, ...options });
const stateOf = async (id: string) =>
  (await db.retreatDate.findUniqueOrThrow({ where: { id } })).liveRecordingState;

/** A finished workshop with one finished recording. */
async function recordedWorkshop(extra = {}) {
  const workshop = await createWorkshop({ liveRoomState: "ended", ...extra });
  const recordingId = randomUUID();
  await handleWorkshopRecordingEvent({
    roomName: workshop.room,
    recordingId,
    failed: false,
    startedAt: new Date(Date.now() - 3_600_000),
    durationSeconds: 3000,
    error: null,
  });
  const video = await db.replayAsset.findUniqueOrThrow({
    where: { dailyRecordingId: recordingId },
  });
  return { ...workshop, recordingId, videoId: video.id };
}

const upload = async (id: string, fileName = "Slides.pdf", kind = "file") =>
  (await prepareUpload(id, { fileName, kind })).fileId;

describe("workshop files and replays", () => {
  beforeAll(async () => {
    for (const name of ["admin", "asha", "ben", "stranger"] as const)
      people[name] = (
        await db.user.create({
          data: {
            email: address(name),
            firstName: name,
            role: name === "admin" ? "admin" : undefined,
            emailVerified: new Date(),
          },
        })
      ).id;
  });
  beforeEach(() => {
    vi.clearAllMocks();
    daily.startPresenterRecording.mockImplementation(async () => ({ recordingId: randomUUID() }));
    daily.listRoomRecordings.mockResolvedValue([]);
    storage.getStoredFileSize.mockResolvedValue(1234);
  });
  afterAll(async () => {
    const events = { retreatDate: { externalDateId: { startsWith: prefix } } };
    await db.retreatBooking.deleteMany({ where: events });
    await db.retreatDate.deleteMany({ where: events.retreatDate });
    await db.mediaFile.deleteMany({ where: { resources: { none: {} }, replayAsset: null } });
    await db.adminActionLog.deleteMany({ where: { actorUserId: people.admin } });
    await db.user.deleteMany({ where: { email: { startsWith: prefix } } });
  });

  describe("recording", () => {
    it("starts by itself once, so rejoining can't undo a host's choice to stop", async () => {
      const { id } = await createWorkshop();
      expect(await start(id, { automatic: true })).toBe("recording");
      expect(await start(id, { automatic: true })).toBe("recording");
      expect(daily.startPresenterRecording).toHaveBeenCalledTimes(1);
      expect(await stopWorkshopRecording(id)).toBe("stopped");
      expect(await start(id, { automatic: true })).toBe("stopped");
      expect(daily.startPresenterRecording).toHaveBeenCalledTimes(1);
      // Resuming makes a second video.
      expect(await start(id)).toBe("recording");
      expect(await db.replayAsset.count({ where: { retreatDateId: id } })).toBe(2);
    });

    it("keeps trying while the room fills, then says it failed and tells Shruti once", async () => {
      const { id } = await createWorkshop();
      daily.startPresenterRecording.mockRejectedValue(
        new Error("DAILY_START_RECORDING_FAILED:404:not found")
      );
      await expect(start(id, { automatic: true, lastAttempt: false })).rejects.toThrow(
        "ROOM_NOT_READY"
      );
      expect(await stateOf(id)).toBe("idle");
      expect(email).not.toHaveBeenCalled();
      await expect(start(id, { automatic: true })).rejects.toThrow("DAILY_START");
      await expect(start(id)).rejects.toThrow("DAILY_START");
      expect(await stateOf(id)).toBe("failed");
      expect(subjects()).toEqual(["Recording problem: Sleep and stress"]);
    });

    it("treats a recording that is already running as running", async () => {
      const { id } = await createWorkshop();
      daily.startPresenterRecording.mockRejectedValue(
        new Error("DAILY_START_RECORDING_FAILED:400:has an active stream")
      );
      expect(await start(id)).toBe("recording");
      expect(email).not.toHaveBeenCalled();
    });

    it("never records a workshop that promised not to, or an ordinary one", async () => {
      await expect(start((await createWorkshop({ isRecorded: false })).id)).rejects.toThrow();
      const ordinary = await createWorkshop({ educationalFeatures: false });
      await expect(start(ordinary.id)).rejects.toThrow();
      expect(daily.startPresenterRecording).not.toHaveBeenCalled();
      expect(
        await handleWorkshopRecordingEvent({
          roomName: ordinary.room,
          recordingId: "ordinary",
          failed: false,
          startedAt: null,
          durationSeconds: null,
          error: null,
        })
      ).toBe(false);
    });

    it("notices when Daily stops by itself, and ignores repeated messages", async () => {
      const { id, room } = await createWorkshop();
      const recordingId = randomUUID();
      daily.startPresenterRecording.mockResolvedValue({ recordingId });
      await start(id);
      const message = {
        roomName: room,
        recordingId,
        failed: false,
        startedAt: new Date(),
        durationSeconds: 60,
        error: null,
      };
      await handleWorkshopRecordingEvent(message);
      await handleWorkshopRecordingEvent(message);
      expect(await stateOf(id)).toBe("stopped");
      expect(await db.replayAsset.findMany({ where: { retreatDateId: id } })).toMatchObject([
        { status: "ready", dailyRecordingId: recordingId },
      ]);
    });

    it("finds a recording whose message never arrived", async () => {
      const { id } = await createWorkshop({
        liveRoomState: "ended",
        liveRecordingState: "stopped",
      });
      daily.listRoomRecordings.mockResolvedValue([
        {
          recordingId: randomUUID(),
          status: "finished",
          startedAt: new Date(),
          durationSeconds: 9,
        },
      ]);
      expect((await getReplayReview(id)).videos).toMatchObject([{ status: "ready" }]);
    });
  });

  describe("replay access", () => {
    it("gives nothing until Shruti publishes, then only to people with a paid booking", async () => {
      const workshop = await recordedWorkshop();
      const { id, bookings, videoId, recordingId } = workshop;
      expect((await getWorkshopLibrary(bookings.asha, people.asha)).replay.status).toBe("coming");
      await expect(getMemberReplay(bookings.asha, people.asha)).rejects.toThrow("REPLAY_NOT_READY");

      await change(id, { action: "publish", videoId });
      expect((await getMemberReplay(bookings.asha, people.asha)).url).toBe(
        `https://daily.example/${recordingId}`
      );
      await expect(getMemberReplay(bookings.asha, people.stranger)).rejects.toThrow("NOT_FOUND");
      await expect(getMemberReplay(bookings.asha, people.ben)).rejects.toThrow("NOT_FOUND");

      // Refunding one person leaves everyone else alone.
      await db.retreatBooking.update({
        where: { id: bookings.asha },
        data: { bookingStatus: "refunded", paymentStatus: "refunded" },
      });
      await expect(getMemberReplay(bookings.asha, people.asha)).rejects.toThrow();
      expect((await getMemberReplay(bookings.ben, people.ben)).url).toBeTruthy();

      await db.retreatDate.update({ where: { id }, data: { status: "cancelled" } });
      await expect(getMemberReplay(bookings.ben, people.ben)).rejects.toThrow("FORBIDDEN");
    });

    it("keeps separate dates separate", async () => {
      const first = await recordedWorkshop();
      const second = await recordedWorkshop();
      await expect(
        change(first.id, { action: "publish", videoId: second.videoId })
      ).rejects.toThrow("NOT_FOUND");
      await change(first.id, { action: "publish", videoId: first.videoId });
      await expect(getMemberReplay(second.bookings.asha, people.asha)).rejects.toThrow(
        "REPLAY_NOT_READY"
      );
    });

    it("keeps everyone's end date when the video is replaced", async () => {
      const { id, bookings, videoId } = await recordedWorkshop();
      const before = await change(id, { action: "publish", videoId });
      const fileId = await upload(id, "Edited.mp4", "video");
      const added = await change(id, { action: "add_upload", fileId });
      const edited = added.videos.find((video) => video.uploadedName === "Edited.mp4")!;
      const after = await change(id, { action: "publish", videoId: edited.id });
      expect(after.accessEndsAt).toBe(before.accessEndsAt);
      expect((await getMemberReplay(bookings.asha, people.asha)).url).toContain("Edited.mp4");
      await expect(change(id, { action: "delete_video", videoId: edited.id })).rejects.toThrow(
        "REPLAY_PUBLISHED"
      );
    });

    it("ends after the replay period except for someone given longer, and files stay open", async () => {
      const { id, bookings, videoId } = await recordedWorkshop();
      await change(id, { action: "publish", videoId });
      const list = await addWorkshopFile(id, { fileId: await upload(id), title: "Slides" });
      const file = list.files[0].id;
      await updateWorkshopFile(id, file, { release: "after_event" });
      const review = await getReplayReview(id);
      const asha = review.people.find((person) => person.email === address("asha"))!;
      const extend = (days: number) =>
        change(id, {
          action: "extend",
          personId: asha.id,
          until: new Date(Date.now() + days * DAY).toISOString(),
        });
      await expect(extend(20)).rejects.toThrow("EXTENSION_TOO_SHORT");
      await expect(extend(400)).rejects.toThrow("EXTENSION_TOO_LONG");
      await extend(60);
      await db.retreatDate.update({
        where: { id },
        data: { replayPublishedAt: new Date(Date.now() - 31 * DAY) },
      });
      expect((await getMemberReplay(bookings.asha, people.asha)).url).toBeTruthy();
      await expect(getMemberReplay(bookings.ben, people.ben)).rejects.toThrow("REPLAY_EXPIRED");
      const library = await getWorkshopLibrary(bookings.ben, people.ben);
      expect(library.replay.status).toBe("ended");
      expect(library.files).toMatchObject([{ title: "Slides", fileName: "Slides.pdf" }]);
      expect(await getMemberFileLink(bookings.ben, people.ben, file)).toContain("Slides.pdf");
    });

    it("refuses to publish early, or anything for a workshop that wasn't recorded", async () => {
      const live = await recordedWorkshop({ liveRoomState: "started" });
      await expect(change(live.id, { action: "publish", videoId: live.videoId })).rejects.toThrow(
        "WORKSHOP_NOT_FINISHED"
      );
      const { id, bookings } = await createWorkshop({ isRecorded: false });
      await expect(change(id, { action: "unpublish" })).rejects.toThrow("REPLAY_NOT_PROMISED");
      expect((await getWorkshopLibrary(bookings.asha, people.asha)).replay.status).toBe("none");
    });

    it("does nothing at all for an ordinary workshop", async () => {
      const { id, bookings } = await createWorkshop({ educationalFeatures: false });
      await expect(getReplayReview(id)).rejects.toThrow("NOT_EDUCATIONAL_WORKSHOP");
      await expect(prepareUpload(id, { fileName: "a.pdf", kind: "file" })).rejects.toThrow();
      await expect(getWorkshopLibrary(bookings.asha, people.asha)).rejects.toThrow();
    });
  });

  describe("replay chat", () => {
    const say = (workshop: Workshop, name: "admin" | "asha", text: string, extra = {}) =>
      db.retreatLiveChatMessage.create({
        data: {
          retreatDateId: workshop.id,
          senderUserId: people[name],
          text,
          createdAt: new Date(Date.now() - 3_600_000 + 90_000),
          expiresAt: new Date(Date.now() + DAY),
          ...extra,
        },
      });

    it("outlives the live copy, hides what Shruti hides, and never names or leaks anyone", async () => {
      const workshop = await recordedWorkshop();
      const { id, bookings, videoId } = workshop;
      await say(workshop, "asha", "Hello everyone");
      await say(workshop, "asha", "I take medication for this");
      await say(workshop, "admin", "Welcome");
      await say(workshop, "asha", "Removed at the time", { deletedAt: new Date() });
      await db.workshopQuestion.create({
        data: { retreatDateId: id, askerUserId: people.asha, text: "A private question" },
      });
      await change(id, { action: "publish", videoId });
      expect((await getMemberReplay(bookings.ben, people.ben)).chat).toEqual([]);
      expect(await db.workshopReplayMessage.count({ where: { retreatDateId: id } })).toBe(0);

      const review = await change(id, { action: "chat", mode: "timed", offsetSeconds: -30 });
      const personal = review.chat.messages.find((message) => /medication/.test(message.text))!;
      await change(id, { action: "message", messageId: personal.id, hidden: true });
      await db.retreatLiveChatMessage.updateMany({
        where: { retreatDateId: id },
        data: { expiresAt: new Date(0) },
      });
      await purgeExpiredRetreatChat();

      const replay = await getMemberReplay(bookings.ben, people.ben);
      expect(replay.chat.map(({ text, isHost }) => ({ text, isHost }))).toEqual(
        expect.arrayContaining([
          { text: "Hello everyone", isHost: false },
          { text: "Welcome", isHost: true },
        ])
      );
      expect(replay.chat).toHaveLength(2);
      expect(replay.chat[0].seconds).toBeGreaterThanOrEqual(59);
      expect(replay.chat[0].seconds).toBeLessThanOrEqual(61);
      expect(JSON.stringify(replay)).not.toMatch(/asha|medication|private question|Removed/i);
      const { text } = await exportReplayChat(id);
      expect(text).toMatch(/Attendee: Hello everyone/);
      expect(text).not.toMatch(/asha|medication|private question/i);
    });

    it("is included when someone exports or deletes their account", async () => {
      const leaver = await db.user.create({
        data: { email: address("leaver"), emailVerified: new Date() },
      });
      const { id } = await recordedWorkshop();
      await db.workshopReplayMessage.create({
        data: {
          retreatDateId: id,
          chatMessageId: randomUUID(),
          senderUserId: leaver.id,
          text: "My message",
          sentAt: new Date(),
        },
      });
      expect((await buildUserExportData(leaver.id)).workshopReplayMessages).toHaveLength(1);
      await executePrivacyDeletion(people.admin, leaver.id);
      expect(await db.workshopReplayMessage.count({ where: { retreatDateId: id } })).toBe(0);
      await db.privacyRequest.deleteMany({ where: { userId: leaver.id } });
      await db.user.delete({ where: { id: leaver.id } });
    });
  });

  describe("files", () => {
    it("opens each file only when its rule allows", async () => {
      const { id, bookings } = await createWorkshop();
      const { files } = await addWorkshopFile(id, { fileId: await upload(id), title: "Slides" });
      const file = files[0].id;
      const open = () => getMemberFileLink(bookings.asha, people.asha, file);
      await expect(open()).rejects.toThrow("NOT_FOUND");
      await updateWorkshopFile(id, file, { release: "at_booking" });
      expect(await open()).toContain("Slides.pdf");
      await updateWorkshopFile(id, file, { release: "after_event" });
      await expect(open()).rejects.toThrow("NOT_FOUND");
      await expect(updateWorkshopFile(id, file, { release: "scheduled" })).rejects.toThrow(
        "RELEASE_TIME_REQUIRED"
      );
      const at = (time: number) => new Date(time).toISOString();
      await updateWorkshopFile(id, file, { release: "scheduled", releaseAt: at(Date.now() + DAY) });
      await expect(open()).rejects.toThrow("NOT_FOUND");
      await updateWorkshopFile(id, file, { releaseAt: at(Date.now() - DAY) });
      expect(await open()).toBeTruthy();
      // An old time must not share a file the moment its rule becomes manual.
      await updateWorkshopFile(id, file, { release: "manual" });
      await expect(open()).rejects.toThrow("NOT_FOUND");
      await updateWorkshopFile(id, file, { releaseAt: at(Date.now()) });
      expect(await open()).toBeTruthy();
      await expect(getMemberFileLink(bookings.asha, people.stranger, file)).rejects.toThrow();
    });

    it("refuses unsafe types and files that never arrived", async () => {
      const { id } = await createWorkshop();
      for (const fileName of ["page.html", "picture.svg", "no-ending", "x.constructor"])
        await expect(upload(id, fileName)).rejects.toThrow("FILE_TYPE");
      await expect(upload(id, "film.mov", "video")).rejects.toThrow("VIDEO_TYPE");
      storage.getStoredFileSize.mockResolvedValue(null);
      const fileId = await upload(id);
      await expect(addWorkshopFile(id, { fileId, title: "Slides" })).rejects.toThrow(
        "UPLOAD_INCOMPLETE"
      );
    });

    it("shares one stored copy with a repeat, and deletes it only when nobody uses it", async () => {
      const source = await createWorkshop();
      const target = await createWorkshop({ startsAt: new Date(Date.now() + 7 * DAY) });
      const added = await addWorkshopFile(source.id, {
        fileId: await upload(source.id),
        title: "Slides",
      });
      await updateWorkshopFile(source.id, added.files[0].id, { release: "at_booking" });
      await db.$transaction(async (tx) => {
        const [from, to] = await Promise.all(
          [source.id, target.id].map((id) => tx.retreatDate.findUniqueOrThrow({ where: { id } }))
        );
        await copyWorkshopFiles(tx, from, to);
      });
      const [copy] = await db.workshopResource.findMany({ where: { retreatDateId: target.id } });
      expect(copy).toMatchObject({ title: "Slides", release: "at_booking" });
      await removeWorkshopFile(source.id, added.files[0].id);
      expect(storage.deleteStoredFile).not.toHaveBeenCalled();
      await removeWorkshopFile(target.id, copy.id);
      expect(storage.deleteStoredFile).toHaveBeenCalledTimes(1);
      expect(await db.mediaFile.count({ where: { id: copy.mediaFileId } })).toBe(0);
    });
  });

  describe("deleting after 12 months", () => {
    it("deletes questions a year after the workshop, and no sooner", async () => {
      const old = await createWorkshop({ endsAt: new Date(Date.now() - 366 * DAY) });
      const recent = await createWorkshop({ endsAt: new Date(Date.now() - 364 * DAY) });
      for (const { id } of [old, recent])
        await db.workshopQuestion.create({
          data: { retreatDateId: id, askerUserId: people.asha, text: "Why?" },
        });
      await maintainWorkshopRecordings();
      const left = (id: string) => db.workshopQuestion.count({ where: { retreatDateId: id } });
      expect(await left(old.id)).toBe(0);
      expect(await left(recent.id)).toBe(1);
    });

    it("warns Shruti, waits, then deletes the video and its chat", async () => {
      const { id, bookings, videoId, recordingId } = await recordedWorkshop({
        endsAt: new Date(Date.now() - 10 * DAY),
      });
      await change(id, { action: "publish", videoId });
      await db.workshopReplayMessage.create({
        data: {
          retreatDateId: id,
          chatMessageId: randomUUID(),
          senderUserId: people.asha,
          text: "Hi",
          sentAt: new Date(),
        },
      });
      const warnings = () =>
        email.mock.calls.filter(([message]) => message.metadata?.retreatDateId === id).length;
      // Moving this video's dates back stands in for time passing.
      const pass = async (days: number) => {
        const video = await db.replayAsset.findUniqueOrThrow({ where: { id: videoId } });
        const earlier = (date: Date | null) => date && new Date(date.getTime() - days * DAY);
        await db.replayAsset.update({
          where: { id: videoId },
          data: {
            deleteAfterAt: earlier(video.deleteAfterAt),
            deletionWarnedAt: earlier(video.deletionWarnedAt),
          },
        });
        await maintainWorkshopRecordings();
      };
      await pass(300);
      expect(warnings()).toBe(0);
      await pass(40);
      await pass(1);
      expect(warnings()).toBe(1);
      await pass(23);
      expect(daily.deleteRecording).not.toHaveBeenCalledWith(recordingId);
      await pass(2);
      expect(daily.deleteRecording).toHaveBeenCalledWith(recordingId);
      expect(await db.workshopReplayMessage.count({ where: { retreatDateId: id } })).toBe(0);
      expect((await getWorkshopLibrary(bookings.asha, people.asha)).replay.status).toBe("ended");
    });

    it("never deletes without notice, and leaves these videos out of the older clean-up", async () => {
      const { videoId, recordingId } = await recordedWorkshop();
      await db.replayAsset.update({ where: { id: videoId }, data: { deleteAfterAt: new Date(0) } });
      await cleanupExpiredReplayAssets();
      await maintainWorkshopRecordings();
      expect(daily.deleteRecording).not.toHaveBeenCalledWith(recordingId);
      await db.replayAsset.update({
        where: { id: videoId },
        data: { deletionWarnedAt: new Date(Date.now() - 15 * DAY) },
      });
      await maintainWorkshopRecordings();
      expect(daily.deleteRecording).toHaveBeenCalledWith(recordingId);
    });
  });
});
