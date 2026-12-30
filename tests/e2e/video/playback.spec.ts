import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import { createRequire } from "node:module";

// Use the bundler already supplied by Vitest/Vite; no app server or Daily room needed.
const require = createRequire(import.meta.url);
const viteRequire = createRequire(require.resolve("vitest/package.json"));
const bundlerRequire = createRequire(viteRequire.resolve("vite/package.json"));
const postcss = bundlerRequire("postcss") as (plugins: unknown[]) => {
  process: (css: string, options: { from: string }) => Promise<{ css: string }>;
};
const { build } = bundlerRequire("esbuild") as {
  build: (options: Record<string, unknown>) => Promise<{ outputFiles: { text: string }[] }>;
};

test("workshop playback, layout, mute notification and disconnection", async ({ page }) => {
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { InstructorView, ParticipantView, VideoRoom } from './src/components/video/video-room';
        const canvas = document.createElement('canvas');
        canvas.width = 320; canvas.height = 180;
        canvas.getContext('2d').fillRect(0, 0, 320, 180);
        const track = canvas.captureStream(1).getVideoTracks()[0];
        const guest = { id:'guest', userId:'guest', name:'Test attendee', initials:'TA',
          isLocal:false, isInstructor:false, isMuted:true, isCameraOn:false,
          audioTrack:null, videoTrack:track };
        const handlers = {};
        window.subscriptionUpdates = [];
        const local = {session_id:'local', user_id:'guest', user_name:'Test attendee', local:true, tracks:{}};
        const owner = {session_id:'host', user_id:'host', user_name:'Host', owner:true, tracks:{}};
        let audio = true;
        window.roomParticipants = {local, host:owner};
        window.testTrack = track;
        window.DailyIframe = {createCallObject: () => ({
          on: (name, handler) => { (handlers[name] ||= []).push(handler); }, off: () => {},
          join: async (options) => { (window.joinOptions ||= []).push(options); }, leave: async () => {}, destroy: async () => {},
          participants: () => window.roomParticipants, localAudio: () => audio,
          setLocalAudio: (value) => { audio = value; }, setLocalVideo: () => {},
          updateParticipants: (updates) => { window.subscriptionUpdates.push(updates); },
          updateReceiveSettings: async () => ({}),
        })};
        window.fetch = async () => ({ok:true, json:async () => ({token:'test',roomUrl:'https://test.daily.co/test'})});
        window.emitCallEvent = (name, data) => (handlers[name] || []).forEach(fn => fn(data));
        function App() {
          const [live, setLive] = React.useState(false);
          const [on, setOn] = React.useState(false);
          const [gallery, setGallery] = React.useState(false);
          const [focus, setFocus] = React.useState(false);
          const [chat, setChat] = React.useState(true);
          const host = {...guest, id:'host', userId:'host', name:'Host', isInstructor:true, isCameraOn:true};
          if (live) return <VideoRoom sessionId="test" roomTokenEndpoint="/token" attendanceEndpoint={null} chatEndpoint={null} mode="retreat" isInstructor={false} className="Test workshop" classTime="Today" classDuration="1 hour" registeredCount={2} onLeave={() => setLive(false)} />;
          return <><button onClick={() => setLive(true)}>Test live lifecycle</button><button onClick={() => setGallery(true)}>Four attendees</button>
            <button onClick={() => setFocus(true)}>Participant focus</button>
            <button onClick={() => setChat(!chat)}>Toggle chat</button>
            <button onClick={() => setOn(!on)}>Toggle camera</button>
            {focus ? <div style={{display:'flex', height:500, width:'100%'}}>
              <ParticipantView instructor={host} selfParticipant={{...guest,isCameraOn:true}} participants={[]} showSelfView={true} communityMode={false} />
              {chat ? <aside style={{width:320,flexShrink:0}}>Chat</aside> : null}
            </div> : <div style={{display:"flex",height:600}}><InstructorView instructor={null} participants={gallery ? [1,2,3,4].map(id => ({...guest, id:String(id), name:'Guest '+id, isCameraOn:true})) : [{...guest, isCameraOn:on}]}
              communityMode={false} onMute={() => {}} onRemove={() => {}} /></div>}
          </>;
        }
        createRoot(document.getElementById('root')).render(<App />);
      `,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [
      {
        name: "mock-auth",
        setup(plugin: {
          onResolve: (options: { filter: RegExp }, handler: () => object) => void;
          onLoad: (options: { filter: RegExp; namespace: string }, handler: () => object) => void;
        }) {
          plugin.onResolve({ filter: /^@daily-co\/daily-js$/ }, () => ({
            path: "daily",
            namespace: "mock-daily",
          }));
          plugin.onLoad({ filter: /.*/, namespace: "mock-daily" }, () => ({
            contents: "export default window.DailyIframe;",
            loader: "js",
          }));
          plugin.onResolve({ filter: /auth-context$/ }, () => ({
            path: "auth",
            namespace: "mock-auth",
          }));
          plugin.onLoad({ filter: /.*/, namespace: "mock-auth" }, () => ({
            contents: "export const useAuth = () => ({user:null});",
            loader: "js",
          }));
        },
      },
    ],
  });
  await page.setContent('<div id="root"></div>');
  const css = await postcss([tailwindcss()]).process(readFileSync("src/styles/index.css", "utf8"), {
    from: path.resolve("src/styles/index.css"),
  });
  await page.addStyleTag({ content: css.css });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.getByText("Test attendee")).toBeVisible();
  await expect(page.locator("video")).toHaveCount(0);
  // Let the initial effect run while Daily's persistent track is not playable.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByRole("button", { name: "Toggle camera" }).click();
    await expect(page.locator("video")).toHaveCount(1);
    await expect
      .poll(() =>
        page
          .locator("video")
          .evaluate(
            (video: HTMLVideoElement) =>
              video.srcObject instanceof MediaStream &&
              video.srcObject.getVideoTracks().length === 1
          )
      )
      .toBe(true);
    await page.getByRole("button", { name: "Toggle camera" }).click();
    await expect(page.locator("video")).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.getByRole("button", { name: "Four attendees" }).click();
  const tiles = page.locator('[aria-label="Workshop participants"] > div > div');
  await expect(tiles).toHaveCount(4);
  const boxes = await tiles.evaluateAll((elements) =>
    elements.map((element) => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })
  );
  expect(boxes[0].y).toBe(boxes[1].y);
  expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
  for (const box of boxes) expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
  await page.getByRole("button", { name: "Participant focus" }).click();
  for (let i = 0; i < 2; i++) {
    const selfVideo = page.locator("video").last();
    await expect(selfVideo).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Toggle chat" }).click();
  }
  await page.getByRole("button", { name: "Test live lifecycle" }).click();
  await expect(page.getByRole("button", { name: "Leave" })).toBeVisible();
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect(page.locator("header")).toBeHidden();
  await expect(page.getByRole("button", { name: "Leave", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Exit fullscreen", exact: true }).click();
  await expect(page.locator("header")).toBeVisible();
  await page.evaluate(() => {
    const emit = (window as unknown as { emitCallEvent: (name: string, data?: unknown) => void })
      .emitCallEvent;
    emit("app-message", {
      fromId: "host",
      data: { type: "moderation", action: "mute", targetUserId: "guest" },
    });
  });
  // An attendee cannot end the session or impersonate the host in chat.
  await page.evaluate(() => {
    const emit = (window as unknown as { emitCallEvent: (name: string, data?: unknown) => void })
      .emitCallEvent;
    emit("app-message", { fromId: "local", data: { type: "room-ended" } });
    emit("app-message", {
      fromId: "local",
      data: {
        type: "chat-message",
        message: { id: "m1", text: "Forged", sender: "Host", userId: "host", type: "announcement" },
      },
    });
  });
  await expect(page.getByRole("button", { name: "Leave", exact: true })).toBeVisible();
  const chat = page.getByRole("log");
  await expect(chat).toContainText("Test attendee");
  await expect(chat).not.toContainText("Host");
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { subscriptionUpdates: Record<string, unknown>[] })
          .subscriptionUpdates[0]
    )
  ).toEqual({
    host: {
      setSubscribedTracks: { audio: true, video: true, screenVideo: false, screenAudio: false },
    },
  });
  await expect(page.getByRole("status")).toContainText(
    "Your instructor muted your microphone. You can unmute when you’re ready."
  );
  await page.getByRole("button", { name: "Unmute", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mute", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  // Only a host's screen is shown, even if an attendee's somehow reached the room.
  const share = (id: "host" | "local2", owner: boolean) =>
    page.evaluate(
      ([sessionId, isOwner]) => {
        const room = window as unknown as {
          roomParticipants: Record<string, unknown>;
          testTrack: MediaStreamTrack;
          emitCallEvent: (name: string) => void;
        };
        room.roomParticipants = {
          ...room.roomParticipants,
          [String(sessionId)]: {
            session_id: sessionId,
            user_id: sessionId,
            user_name: isOwner ? "Host" : "Another attendee",
            owner: isOwner,
            tracks: { screenVideo: { state: "playable", persistentTrack: room.testTrack } },
          },
        };
        room.emitCallEvent("participant-updated");
      },
      [id, owner] as const
    );
  await share("local2", false);
  await expect(page.getByLabel("Another attendee’s shared screen")).toHaveCount(0);
  await share("host", true);
  await expect(page.getByLabel("Host’s shared screen")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share screen" })).toHaveCount(0);

  const network = (networkState: string) =>
    page.evaluate(
      (state) =>
        (
          window as unknown as { emitCallEvent: (name: string, data: unknown) => void }
        ).emitCallEvent("network-quality-change", { networkState: state }),
      networkState
    );
  await network("bad");
  await expect(page.getByText("Your connection is weak.", { exact: false })).toBeVisible();
  await network("good");
  await expect(page.getByText("Your connection is weak.", { exact: false })).toHaveCount(0);

  const drop = () =>
    page.evaluate(() =>
      (window as unknown as { emitCallEvent: (name: string) => void }).emitCallEvent("left-meeting")
    );
  await page.getByRole("button", { name: "Mute", exact: true }).click();
  await drop();
  await page.getByRole("button", { name: "Rejoin", exact: true }).click();
  await expect(page.getByRole("button", { name: "Leave", exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as unknown as { joinOptions: { startAudioOff: boolean }[] }).joinOptions.at(-1)
    )
  ).toMatchObject({ startAudioOff: true });
  await drop();
  await expect(
    page.getByRole("heading", { name: "You’re no longer in the workshop" })
  ).toBeVisible();
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Clap", exact: true })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Live chat" })).toHaveCount(0);
});
