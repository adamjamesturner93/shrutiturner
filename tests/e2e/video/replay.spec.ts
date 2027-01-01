import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { ReplayReviewDto } from "../../../src/lib/retreats/workshop-replay";
import { bundlePage } from "./page-bundle";

// The real replay and file screens, with a stand-in for the server.
const ORIGIN = "http://localhost:4998";
const PICTURES = process.env.LIVE_TEACHING_PICTURES;
let script = "";
let css = "";

test.beforeAll(async () => {
  ({ script, css } = await bundlePage(`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { WorkshopLibrary } from './src/components/workshop-library';
    import { WorkshopReplay } from './src/components/admin/workshop-replay';
    import { WorkshopFiles } from './src/components/admin/workshop-files';
    createRoot(document.getElementById('root')).render(
      <main className="mx-auto max-w-4xl space-y-6 p-4"><h1>Sleep and stress</h1>
        {window.screenName === 'attendee'
          ? <WorkshopLibrary bookingId="booking" />
          : <><WorkshopReplay retreatId="date" /><WorkshopFiles retreatId="date" /></>}
      </main>
    );
  `));
});

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const review: ReplayReviewDto = {
  isRecorded: true,
  ended: true,
  recordingState: "stopped",
  storageReady: true,
  checkFailed: false,
  timezone: "Europe/London",
  accessDays: 30,
  publishedAt: null,
  publishedVideoId: null,
  accessEndsAt: null,
  deletesAt: null,
  videos: [
    {
      id: "v1",
      uploadedName: null,
      status: "ready",
      startedAt: inDays(-1),
      createdAt: inDays(-1),
      durationSeconds: 3725,
      deletesAt: inDays(364),
    },
    {
      id: "v2",
      uploadedName: "Sleep and stress edited.mp4",
      status: "ready",
      startedAt: null,
      createdAt: inDays(0),
      durationSeconds: null,
      deletesAt: inDays(365),
    },
  ],
  chat: {
    mode: "timed",
    offsetSeconds: 0,
    available: 2,
    messages: [
      {
        id: "m1",
        sender: "Shruti",
        isHost: true,
        text: "Welcome, everyone.",
        hidden: false,
        seconds: 0,
      },
      {
        id: "m2",
        sender: "Asha",
        isHost: false,
        text: "I take medication for this.",
        hidden: false,
        seconds: 1500,
      },
    ],
  },
  people: [{ id: "p1", name: "Asha Khan", email: "asha@example.com", extendedUntil: null }],
};

type Call = { method: string; path: string; body: Record<string, unknown> | null };

async function openScreen(
  page: Page,
  screenName: "attendee" | "admin",
  options: { replay?: object; expired?: boolean } = {}
) {
  const calls: Call[] = [];
  let saved = structuredClone(review);
  let files = [
    {
      id: "f1",
      title: "Workshop slides",
      fileName: "slides.pdf",
      sizeBytes: 2_400_000,
      release: "manual",
      releaseAt: null as string | null,
      released: false,
    },
  ];
  const ok = (data: unknown) => ({ json: { success: true, data } });
  await page.route(`${ORIGIN}/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Replay</title><body><div id="root"></div></body></html>',
      });
    const body = request.postDataJSON() as Call["body"];
    calls.push({ method: request.method(), path: pathname, body });
    if (pathname === "/api/me/workshops/booking")
      return route.fulfill(
        ok({
          title: "Sleep and stress",
          timezone: "Europe/London",
          ended: true,
          files: [
            { id: "f1", title: "Workshop slides", fileName: "slides.pdf", sizeBytes: 2_400_000 },
          ],
          replay: { status: "available", until: inDays(30), accessDays: 30, ...options.replay },
        })
      );
    if (pathname === "/api/me/workshops/booking/replay") {
      if (options.expired)
        return route.fulfill({
          status: 410,
          json: { success: false, error: { message: "Your access to this replay has ended." } },
        });
      return route.fulfill(
        ok({
          url: await page.evaluate(() => (window as unknown as { video: string }).video),
          until: inDays(30),
          chatMode: "timed",
          chat: [
            { id: "m1", isHost: true, text: "Welcome, everyone.", seconds: 0 },
            { id: "m2", isHost: false, text: "Does caffeine matter?", seconds: 1500 },
          ],
        })
      );
    }
    if (pathname.includes("/workshop-replay/videos/"))
      return route.fulfill(
        ok({ url: await page.evaluate(() => (window as unknown as { video: string }).video) })
      );
    if (pathname.endsWith("/workshop-replay")) {
      if (body?.action === "publish")
        saved = {
          ...saved,
          publishedVideoId: String(body.videoId),
          accessEndsAt: inDays(30),
          deletesAt: inDays(365),
        };
      if (body?.action === "message") saved.chat.messages[1].hidden = Boolean(body.hidden);
      if (body?.action === "extend") saved.people[0].extendedUntil = body.until as string | null;
      return route.fulfill(ok(saved));
    }
    if (pathname.includes("/files")) {
      if (request.method() === "PATCH")
        files = files.map((file) => ({ ...file, ...body, released: Boolean(body?.releaseAt) }));
      return route.fulfill(ok({ storageReady: true, timezone: "Europe/London", files }));
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(async (name) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const pen = canvas.getContext("2d")!;
    const paint = setInterval(() => {
      pen.fillStyle = "#f7f1e8";
      pen.fillRect(0, 0, 640, 360);
      pen.fillStyle = "#2d3b36";
      pen.font = "32px sans-serif";
      pen.fillText("How sleep and stress interact", 80, 180);
    }, 50);
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: "video/webm" });
    const parts: Blob[] = [];
    recorder.ondataavailable = ({ data }) => parts.push(data);
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await new Promise((resolve) => {
      recorder.onstop = resolve;
      recorder.stop();
    });
    clearInterval(paint);
    Object.assign(window, { screenName: name, video: URL.createObjectURL(new Blob(parts)) });
  }, screenName);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  return calls;
}

async function expectUsable(page: Page, name: string) {
  // Resizing can move a button under the pointer. Check its final colours, not a half-faded one.
  await page.addStyleTag({ content: "* { transition: none !important; }" });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      // Captions are a separate decision. See the pull request.
      .disableRules(["video-caption"])
      .analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);
    if (PICTURES)
      await page.screenshot({ path: `${PICTURES}/${name}-${width}.png`, fullPage: true });
  }
}

const videoReady = (page: Page) =>
  expect
    .poll(() => page.locator("video").evaluate((video: HTMLVideoElement) => video.readyState))
    .toBeGreaterThanOrEqual(1);

test("an attendee watches the replay with its chat and opens files", async ({ page }) => {
  await openScreen(page, "attendee");
  await expect(page.getByText(/Watch as often as you like until/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Workshop slides/ })).toHaveAttribute(
    "href",
    "/api/me/workshops/booking/files/f1"
  );
  await page.getByRole("button", { name: "Watch replay" }).press("Enter");
  await videoReady(page);
  const chat = page.getByRole("list", { name: "Chat messages" });
  await expect(chat).toContainText("Welcome, everyone.");
  // Not until the video reaches that point.
  await expect(chat).not.toContainText("caffeine");
  await expectUsable(page, "8-attendee-replay");
});

test("a link that runs out is renewed once before the attendee is asked to retry", async ({
  page,
}) => {
  const calls = await openScreen(page, "attendee");
  await page.getByRole("button", { name: "Watch replay" }).click();
  await videoReady(page);
  const asked = () => calls.filter(({ path }) => path.endsWith("/replay")).length;
  const fail = () => page.locator("video").dispatchEvent("error");
  await fail();
  await expect.poll(asked).toBe(2);
  // Errors are ignored until the new link has arrived.
  await expect(async () => {
    await fail();
    await expect(page.getByText("The replay stopped.")).toBeVisible({ timeout: 500 });
  }).toPass();
  expect(asked()).toBe(2);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("an ended replay still leaves the files", async ({ page }) => {
  await openScreen(page, "attendee", { replay: { status: "ended", until: null } });
  await expect(page.getByText("The replay is no longer available.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Watch replay" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Workshop slides/ })).toBeVisible();
});

test("access that has just run out is explained", async ({ page }) => {
  await openScreen(page, "attendee", { expired: true });
  await page.getByRole("button", { name: "Watch replay" }).click();
  await expect(page.getByRole("alert")).toHaveText("Your access to this replay has ended.");
});

test("Shruti checks, publishes, replaces and extends a replay", async ({ page }) => {
  const calls = await openScreen(page, "admin");
  const changes = () => calls.flatMap(({ method, body }) => (method === "PATCH" ? [body] : []));
  const questions: string[] = [];
  page.on("dialog", (dialog) => {
    questions.push(dialog.message());
    void dialog.accept();
  });
  const replay = page.getByRole("region", { name: "Replay" });
  await replay.getByRole("button", { name: "Watch Recording" }).click();
  await videoReady(page);
  await replay.getByRole("button", { name: "Hide message from Asha" }).click();
  await expect(replay.getByRole("button", { name: "Show message from Asha" })).toBeEnabled();
  await expect(replay.getByText("Give someone more time")).toHaveCount(0);
  await expectUsable(page, "9-admin-replay");

  await replay.getByRole("button", { name: "Publish", exact: true }).first().click();
  await expect(replay.getByText("Replay published. No email is sent.")).toBeVisible();
  expect(questions[0]).toContain("Everyone who booked can watch it for 30 days");
  await replay.getByRole("button", { name: "Replace the replay with this" }).click();
  await expect(replay.getByText("Replay replaced.")).toBeVisible();
  expect(questions[1]).toContain("Everyone keeps the same end date");

  await replay.getByLabel("Person").selectOption("p1");
  await replay.getByLabel("Can watch until the end of").fill(inDays(60).slice(0, 10));
  await replay.getByRole("button", { name: "Give more time" }).click();
  await expect(replay.getByRole("button", { name: /extra time for Asha Khan/ })).toBeVisible();
  expect(changes().map((body) => body?.action)).toEqual([
    "message",
    "publish",
    "publish",
    "extend",
  ]);
  await expectUsable(page, "10-admin-published");
});

test("Shruti chooses when a file is shared", async ({ page }) => {
  const calls = await openScreen(page, "admin");
  const files = page.getByRole("region", { name: "Files" });
  await expect(files.getByText("Hidden for now")).toBeVisible();
  await files.getByRole("button", { name: "Share now" }).click();
  await expect(files.getByText("People can open this")).toBeVisible();
  await files.getByLabel("When can people open it?").selectOption("scheduled");
  await expect(files.getByRole("button", { name: "Save time" })).toBeDisabled();
  await files.getByLabel("Date and time (Europe/London)").fill("2099-06-10T09:00");
  await files.getByRole("button", { name: "Save time" }).click();
  await expect(files.getByText("Release time saved.")).toBeVisible();
  expect(calls.at(-1)?.body).toEqual({
    release: "scheduled",
    releaseAt: "2099-06-10T08:00:00.000Z",
  });
});
