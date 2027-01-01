import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { bundlePage } from "./page-bundle";

// The real host and attendee pages, with stand-ins for Daily and the server.
test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

const ORIGIN = "http://localhost:4999";
const PICTURES = process.env.LIVE_TEACHING_PICTURES;
let script = "";
let css = "";

test.beforeAll(async () => {
  ({ script, css } = await bundlePage(`
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { DashboardRetreatLive } from './src/views/dashboard/retreat-live';
        import { DashboardRetreatHostLive } from './src/views/dashboard/retreat-host-live';
        const Page = window.testRole === 'host' ? DashboardRetreatHostLive : DashboardRetreatLive;
        createRoot(document.getElementById('root')).render(<main><Page initialData={window.testState} /></main>);
      `));
});

type Requests = { method: string; url: string; body: Record<string, unknown> | null }[];
type RoomWindow = Window & {
  requests: Requests;
  sent: Record<string, unknown>[];
  updates: Record<string, unknown>[];
  joinOptions: { startAudioOff: boolean }[];
  testState: Record<string, unknown>;
  emit: (name: string, data?: unknown) => void;
  setMayUnmute: (value: boolean) => void;
  captionsFail?: boolean;
};

async function openRoom(
  page: Page,
  role: "host" | "attendee",
  options: {
    teaching?: Record<string, boolean> | null;
    captionsFail?: boolean;
    prepared?: boolean;
    recorded?: "idle" | "recording";
    recordingFails?: boolean;
  } = {}
) {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.route(`${ORIGIN}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html lang="en"><title>Workshop</title><body><div id="root"></div></body></html>',
    })
  );
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(
    ({ role, options }) => {
      const room = window as unknown as Record<string, unknown> & RoomWindow;
      const isHost = role === "host";
      const teaching =
        options.teaching === undefined
          ? { attendeesMayUnmute: false, captions: true, questions: true, chat: true }
          : options.teaching;
      room.testRole = role;
      room.testRouter = { push() {}, refresh() {} };
      room.testUser = { id: isHost ? "shruti" : "asha", name: isHost ? "Shruti" : "Asha" };
      room.testState = {
        bookingId: "booking",
        retreatDateId: "date",
        title: "Sleep and stress",
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
        timezone: "Europe/London",
        capacity: 30,
        registeredCount: 3,
        state: "live",
        roomState: options.prepared ? "prepared" : "started",
        displayMode: "presenter",
        focusedPresenterUserId: options.prepared ? null : "shruti",
        defaultMicMuted: true,
        defaultCameraOff: true,
        chatEnabled: true,
        isRecorded: Boolean(options.recorded),
        recordingState: options.recorded || "idle",
        startsRecordingItself: Boolean(options.recorded && teaching),
        teaching,
        ...(teaching ? { exerciseChecks: false } : {}),
      };
      room.captionsFail = options.captionsFail;
      room.requests = [];
      room.sent = [];
      room.updates = [];
      room.joinOptions = [];

      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const pen = canvas.getContext("2d")!;
      const paint = () => {
        pen.fillStyle = "#f7f1e8";
        pen.fillRect(0, 0, 1280, 720);
        pen.fillStyle = "#2d3b36";
        pen.font = "64px sans-serif";
        pen.fillText("How sleep and stress interact", 120, 360);
      };
      paint();
      setInterval(paint, 300);
      const video = canvas.captureStream(5).getVideoTracks()[0];
      const handlers: Record<string, ((data?: unknown) => void)[]> = {};
      const person = (id: string, name: string, owner: boolean, tracks = {}) => ({
        session_id: id,
        user_id: id,
        user_name: name,
        owner,
        local: false,
        tracks,
      });
      const local = {
        ...person(isHost ? "shruti" : "asha", isHost ? "Shruti" : "Asha", isHost),
        local: true,
        permissions: {
          canSend:
            isHost || !teaching || teaching.attendeesMayUnmute
              ? new Set(["video", "audio"])
              : new Set(["video"]),
        },
      };
      const people = {
        local,
        ...(isHost
          ? { asha: person("asha", "Asha", false), sam: person("sam", "Sam (helper)", true) }
          : {
              shruti: person("shruti", "Shruti", true, {
                screenVideo: { state: "playable", persistentTrack: video },
              }),
            }),
        ben: person("ben", "Ben", false),
      };
      let audio = false;
      room.emit = (name, data) => (handlers[name] || []).forEach((handler) => handler(data));
      room.setMayUnmute = (value) => {
        local.permissions.canSend = new Set(value ? ["video", "audio"] : ["video"]);
        if (!value) audio = false;
        room.emit("participant-updated");
      };
      room.DailyIframe = {
        createCallObject: () => ({
          on: (name: string, handler: () => void) => (handlers[name] ||= []).push(handler),
          off() {},
          join: async (value: { startAudioOff: boolean }) => {
            room.joinOptions.push(value);
            audio = !value.startAudioOff;
          },
          leave: async () => {},
          destroy: async () => {},
          participants: () => people,
          localAudio: () => audio,
          setLocalAudio: (value: boolean) => (audio = value),
          setLocalVideo() {},
          updateParticipants: (value: Record<string, unknown>) => room.updates.push(value),
          updateReceiveSettings: async () => ({}),
          sendAppMessage: (value: Record<string, unknown>) => room.sent.push(value),
        }),
      };

      type Question = Record<string, unknown> & { id: string };
      const questions: Question[] = isHost
        ? [
            {
              id: "q1",
              text: "I have asthma. Is the breathing exercise safe for me?",
              answer: null,
              status: "open",
              shared: false,
              createdAt: new Date().toISOString(),
              isMine: false,
              asker: "Asha",
              fromChat: false,
              sharedText: null,
            },
          ]
        : [
            {
              id: "q2",
              text: "How long before bed should I stop looking at screens?",
              answer: "About an hour, if you can.",
              status: "answered",
              shared: true,
              createdAt: new Date().toISOString(),
              isMine: false,
            },
          ];
      room.fetch = async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || "GET";
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        room.requests.push({ method, url, body });
        const reply = (data: unknown, status = 200) =>
          new Response(JSON.stringify(data), {
            status,
            headers: { "Content-Type": "application/json" },
          });
        if (url.includes("/questions")) {
          if (method === "POST")
            questions.push({
              id: `new-${questions.length}`,
              text: body.text || "What about naps?",
              answer: null,
              status: "open",
              shared: false,
              createdAt: new Date().toISOString(),
              isMine: !isHost,
              ...(isHost ? { asker: "Ben", fromChat: true, sharedText: null } : {}),
            });
          if (method === "PATCH") {
            const question = questions.find(({ id }) => url.endsWith(id))!;
            Object.assign(question, body, body.answer ? { status: "answered" } : {});
          }
          return reply({ data: { isHost, questions: structuredClone(questions) } });
        }
        if (url.endsWith("/teaching")) {
          if (body.captions)
            return room.captionsFail
              ? reply({ error: { message: "No" } }, 502)
              : reply({ data: { captions: "started" } });
          room.testState = { ...room.testState, teaching: { ...teaching, ...body } };
          return reply({ data: { ...body, dailySyncStatus: "synced" } });
        }
        if (url.endsWith("/lifecycle")) {
          if (/recording/.test(body.action)) {
            if (options.recordingFails) return reply({ message: "No" }, 409);
            const recordingState = body.action === "start_recording" ? "recording" : "stopped";
            room.testState = { ...room.testState, recordingState };
            room.emit(recordingState === "recording" ? "recording-started" : "recording-stopped");
            return reply({ recordingState });
          }
          if (body.action === "start") room.testState = { ...room.testState, roomState: "started" };
          if (/chat/.test(body.action))
            room.testState = { ...room.testState, chatEnabled: body.action === "enable_chat" };
          return reply(room.testState);
        }
        if (url.includes("/chat"))
          return reply([
            {
              id: "m1",
              text: "What about naps?",
              sender: "Ben",
              userId: "ben",
              type: "message",
              createdAt: new Date().toISOString(),
            },
          ]);
        if (url.includes("token"))
          return reply({
            token: "test",
            roomUrl: "https://test.daily.co/test",
            defaultMicMuted: true,
            focusedPresenterUserId: room.testState.focusedPresenterUserId,
          });
        if (url.includes("display"))
          return reply({ ...room.testState, focusedPresenterUserId: body.focusedPresenterUserId });
        return reply(room.testState);
      };
    },
    { role, options }
  );
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
}

const windowValue = <T>(page: Page, read: (room: RoomWindow) => T) =>
  page.evaluate(`(${read.toString()})(window)`) as Promise<T>;
const emit = (page: Page, name: string, data?: unknown) =>
  page.evaluate(([n, d]) => (window as unknown as RoomWindow).emit(n as string, d), [name, data]);
const picture = async (page: Page, name: string) => {
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}.png` });
};
async function expectUsable(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
}

test("an attendee joins muted, asks privately and speaks only when allowed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openRoom(page, "attendee");
  await expect(page.getByText("You’ll join with your microphone off.")).toBeVisible();
  await expect(page.getByRole("button", { name: /mute/i })).toHaveCount(0);
  await expect(page.getByText("Safety reminder")).toHaveCount(0);
  await expectUsable(page);
  await picture(page, "1-attendee-joining");
  await page.getByRole("button", { name: /join/i }).click();

  await expect(page.getByLabel("Shruti’s shared screen")).toBeVisible();
  expect(await windowValue(page, (room) => room.joinOptions[0].startAudioOff)).toBe(true);
  await expect(page.getByRole("region", { name: "Workshop controls" })).toHaveCount(0);
  await page.getByRole("button", { name: "Microphone off" }).click();
  await expect(page.getByText("Attendee microphones are off for now.")).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();

  await emit(page, "transcription-message", {
    participantId: "shruti",
    text: "Stress keeps your body alert.",
  });
  const captions = page.getByRole("region", { name: "Live captions" });
  await expect(captions).toContainText("Shruti: Stress keeps your body alert.");

  await page.getByRole("button", { name: "Questions" }).last().click();
  await page.getByLabel("Ask a question").fill("Does caffeine matter?");
  await page.getByRole("button", { name: "Send question" }).press("Enter");
  await expect(page.getByText("Your question has been sent.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Your questions" })).toContainText(
    "Does caffeine matter?"
  );
  await expect(page.getByRole("region", { name: "Answers for everyone" })).toContainText(
    "About an hour"
  );
  // The announcement to the room must not carry the question.
  expect(await windowValue(page, (room) => JSON.stringify(room.sent))).not.toContain("caffeine");
  await expectUsable(page);
  await picture(page, "2-attendee-questions");
  await page.getByRole("button", { name: "Hide captions" }).click();
  await expect(captions).toHaveCount(0);

  await page.evaluate(() => (window as unknown as RoomWindow).setMayUnmute(true));
  await expect(page.getByText("You can now unmute when you’d like to speak.")).toBeVisible();
  await page.getByRole("button", { name: "Unmute", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mute", exact: true })).toBeVisible();
  // Another attendee can't mute everyone; a host can.
  const muteAll = { type: "moderation", action: "mute-all" };
  await emit(page, "app-message", { fromId: "ben", data: muteAll });
  await expect(page.getByRole("button", { name: "Mute", exact: true })).toBeVisible();
  await emit(page, "app-message", { fromId: "shruti", data: muteAll });
  await expect(page.getByText("Everyone has been muted.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Unmute", exact: true })).toBeVisible();

  // Rejoining always starts muted, even for someone who was speaking.
  await page.getByRole("button", { name: "Unmute", exact: true }).click();
  await emit(page, "left-meeting");
  await page.getByRole("button", { name: "Rejoin" }).click();
  await expect(page.getByRole("button", { name: "Leave", exact: true })).toBeVisible();
  expect(await windowValue(page, (room) => room.joinOptions.at(-1)!.startAudioOff)).toBe(true);
});

test("an attendee on a phone sees the shared screen first", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoom(page, "attendee");
  await page.getByRole("button", { name: /join/i }).click();
  await expect(page.getByLabel("Shruti’s shared screen")).toBeVisible();
  await expect(page.getByRole("group", { name: "Panel" })).toHaveCount(0);
  await expectUsable(page);
  await picture(page, "3-attendee-phone");
  await page.getByRole("button", { name: "Questions" }).click();
  await expect(page.getByLabel("Ask a question")).toBeInViewport();
  await expectUsable(page);
  await picture(page, "4-attendee-phone-questions");
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByLabel("Ask a question")).toHaveCount(0);
});

test("a host controls microphones, chat, questions and the presenter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openRoom(page, "host");
  await expect(page.getByText("Your microphone is off, so nobody can hear you.")).toBeVisible();
  await expectUsable(page);
  await picture(page, "5-host");
  await emit(page, "transcription-message", { participantId: "shruti", text: "Hello everyone." });
  await expect(page.getByRole("region", { name: "Live captions" })).toContainText(
    "Shruti: Hello everyone."
  );
  await page.getByRole("button", { name: "Unmute now" }).click();
  await expect(page.getByText("Your microphone is off, so nobody can hear you.")).toHaveCount(0);

  const controls = page.getByRole("region", { name: "Workshop controls" });
  await controls.getByRole("button", { name: "May unmute" }).click();
  await expect(controls.getByRole("status")).toContainText("Attendees can now unmute.");
  await expect(controls.getByRole("button", { name: "May unmute" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await controls.getByRole("button", { name: "Mute all attendees" }).click();
  expect(await windowValue(page, (room) => room.updates.at(-1))).toEqual({
    asha: { setAudio: false },
    ben: { setAudio: false },
  });

  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: /Add .*questions/i }).click();
  await page.getByRole("button", { name: "Controls" }).click();
  await controls.getByRole("button", { name: "Closed" }).click();
  await expect(controls.getByRole("status")).toContainText("Chat is closed.");
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("What about naps?");
  await expect(page.getByRole("textbox")).toHaveCount(0);

  await page.getByRole("button", { name: "Questions (2)" }).click();
  await page.getByRole("button", { name: "Write an answer" }).first().click();
  await page.getByLabel("Answer", { exact: true }).fill("Yes, and stop if you feel dizzy.");
  await page.getByLabel("Question as everyone will see it").fill("Is it safe with asthma?");
  await expectUsable(page);
  await picture(page, "6-host-answering");
  await page.getByRole("button", { name: "Save and share with everyone" }).click();
  await expect(page.getByRole("button", { name: "Questions (1)" })).toBeVisible();
  expect(
    await windowValue(page, (room) => room.requests.findLast(({ method }) => method === "PATCH"))
  ).toMatchObject({
    url: "/api/retreats/live/date/questions/q1",
    body: { shared: true, sharedText: "Is it safe with asthma?" },
  });

  await expect(page.getByRole("button", { name: "Make Shruti the presenter" })).toHaveCount(0);
  await page.getByRole("button", { name: "Make Sam (helper) the presenter" }).click();
  await expect(page.getByRole("button", { name: "Make Shruti the presenter" })).toBeVisible();
  expect(await windowValue(page, (room) => room.sent.at(-1))).toMatchObject({
    type: "display-mode",
    presenterUserId: "sam",
  });
});

test("a host is told when captions fail and can try again", async ({ page }) => {
  await openRoom(page, "host", { captionsFail: true });
  // Daily refuses at first in a new room, so a few quiet retries come before the warning.
  await expect(page.getByText("Live captions have stopped.")).toBeVisible({ timeout: 20_000 });
  expect(
    await windowValue(page, (room) => room.requests.filter(({ body }) => body?.captions).length)
  ).toBe(4);
  await expect(page.getByText("Captions aren’t available at the moment.")).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as RoomWindow).captionsFail = false;
  });
  await page.getByRole("button", { name: "Start captions again" }).click();
  await expect(page.getByText("Live captions have stopped.")).toHaveCount(0);
});

test("whoever starts the workshop becomes the presenter, and captions begin", async ({ page }) => {
  await openRoom(page, "host", { prepared: true });
  await expect(page.getByRole("region", { name: "Live captions" })).toHaveCount(0);
  await page.getByRole("button", { name: "Start workshop" }).click();
  await expect(page.getByRole("region", { name: "Live captions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Make Shruti the presenter" })).toHaveCount(0);
  expect(await windowValue(page, (room) => room.sent)).toContainEqual({
    type: "display-mode",
    mode: "presenter",
    presenterUserId: "shruti",
  });
  expect(
    await windowValue(page, (room) => room.requests.some(({ body }) => body?.captions === "start"))
  ).toBe(true);
});

test("features switched off for a workshop are not offered", async ({ page }) => {
  await openRoom(page, "host", {
    teaching: { attendeesMayUnmute: true, captions: false, questions: false, chat: false },
  });
  await expect(page.getByRole("region", { name: "Workshop controls" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Public chat" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Questions|captions/ })).toHaveCount(0);
  expect(
    await windowValue(page, (room) =>
      room.requests.some(({ url }) => /questions|teaching/.test(url))
    )
  ).toBe(false);
});

for (const role of ["host", "attendee"] as const)
  test(`an existing workshop looks the same to the ${role}`, async ({ page }) => {
    await openRoom(page, role, { teaching: null });
    if (role === "attendee") {
      await expect(page.getByText("You’ll join with your microphone off.")).toHaveCount(0);
      await expect(page.getByText("Safety reminder")).toBeVisible();
      await page.getByRole("button", { name: /join/i }).last().click();
    }
    await expect(page.getByRole("button", { name: "Unmute", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Questions|captions|presenter$/ })).toHaveCount(
      0
    );
    await expect(page.getByRole("region", { name: "Workshop controls" })).toHaveCount(0);
    await expect(page.getByText("Your microphone is off, so nobody can hear you.")).toHaveCount(0);
    await emit(page, "app-message", {
      fromId: "shruti",
      data: { type: "moderation", action: "mute-all" },
    });
    expect(
      await windowValue(page, (room) =>
        room.requests.some(({ url }) => /questions|teaching/.test(url))
      )
    ).toBe(false);
  });

const recordingRequests = (page: Page) =>
  windowValue(page, (room) =>
    room.requests.map(({ body }) => body).filter((body) => /recording/.test(String(body?.action)))
  );

test("recording starts with the workshop, and a host can stop and resume it", async ({ page }) => {
  await openRoom(page, "host", { prepared: true, recorded: "idle" });
  await expect(page.getByRole("button", { name: "Start workshop" })).toBeEnabled();
  expect(await recordingRequests(page)).toEqual([]);
  await page.getByRole("button", { name: "Start workshop" }).click();
  await expect(page.getByText("their voice will be in the replay")).toBeVisible();
  await expect(page.getByText("Recording", { exact: true })).toBeVisible();
  expect(await recordingRequests(page)).toMatchObject([
    { action: "start_recording", automatic: true },
  ]);
  await expectUsable(page);
  await picture(page, "6-host-recording");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Stop workshop recording" }).click();
  await expect(page.getByText("Not recording", { exact: true })).toBeVisible();
  await expect(page.getByText("This workshop isn’t being recorded.")).toHaveCount(0);
  await page.getByRole("button", { name: "Start workshop recording" }).click();
  await expect(page.getByText("Recording", { exact: true })).toBeVisible();

  // Daily stopping by itself must not go unnoticed.
  await emit(page, "recording-error");
  await expect(page.getByText("This workshop isn’t being recorded.")).toBeVisible();
  await page.getByRole("button", { name: "Start recording again" }).click();
  await expect(page.getByText("Recording", { exact: true })).toBeVisible();
  // The room asks by itself only once.
  expect((await recordingRequests(page)).filter((body) => body?.automatic)).toHaveLength(1);
});

test("a host is told when recording never starts", async ({ page }) => {
  await openRoom(page, "host", { recorded: "idle", recordingFails: true });
  await expect(page.getByText("This workshop isn’t being recorded.")).toBeVisible({
    timeout: 20_000,
  });
  expect(await recordingRequests(page)).toMatchObject([
    { lastAttempt: false },
    { lastAttempt: false },
    { lastAttempt: false },
    { lastAttempt: true },
  ]);
});

test("attendees are told their voice is recorded, and see when it is on", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoom(page, "attendee", { recorded: "recording" });
  await expect(page.getByText("your voice will be in the replay")).toBeVisible();
  await expect(page.getByText("send your question privately instead")).toBeVisible();
  await expectUsable(page);
  await picture(page, "7-attendee-recording-notice");
  await page.getByRole("button", { name: /join/i }).click();
  await expect(page.getByText("Recording", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /recording/i })).toHaveCount(0);
  await expectUsable(page);
  await emit(page, "recording-stopped");
  await expect(page.getByText("Not recording", { exact: true })).toBeVisible();
});

test("an existing recorded workshop keeps its wording and manual recording", async ({ page }) => {
  await openRoom(page, "host", { teaching: null, recorded: "idle" });
  await expect(page.getByRole("button", { name: "Start workshop recording" })).toBeVisible();
  await expect(page.getByText(/^(Recording|Not recording)$/)).toHaveCount(0);
  expect(await recordingRequests(page)).toEqual([]);
});
