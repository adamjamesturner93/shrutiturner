import { describe, expect, it } from "vitest";
import { planVideoSubscriptions, videoLayerForWidth } from "@/lib/daily/video-subscriptions";

const tracks = (video: true | "staged") => ({
  setSubscribedTracks: { audio: true, video, screenVideo: false, screenAudio: false },
});
const plan = (overrides: Partial<Parameters<typeof planVideoSubscriptions>[0]> = {}) =>
  planVideoSubscriptions({
    participantIds: ["a", "b"],
    alwaysVisibleIds: [],
    visible: { ids: ["a"], tileWidth: 300 },
    applied: new Map(),
    ...overrides,
  });

describe("video subscriptions", () => {
  it("hears everyone but only receives video for tiles on screen", () => {
    const result = plan();
    expect(result.tracks).toEqual({ a: tracks(true), b: tracks("staged") });
    expect(result.layers).toEqual({ a: { video: { layer: 0 } } });
  });

  it("receives everything until the gallery says what it shows", () => {
    const result = plan({ visible: null });
    expect(result.tracks).toEqual({ a: tracks(true), b: tracks(true) });
    expect(result.layers).toEqual({});
  });

  it("sends nothing when nothing changed, and only the differences on a page change", () => {
    const first = plan();
    expect(plan({ applied: first.applied })).toMatchObject({ tracks: {}, layers: {} });
    const next = plan({ applied: first.applied, visible: { ids: ["b"], tileWidth: 300 } });
    expect(next.tracks).toEqual({ a: tracks("staged"), b: tracks(true) });
    expect(next.layers).toEqual({ b: { video: { layer: 0 } } });
  });

  it("restores full quality when a small tile becomes the main view", () => {
    const first = plan();
    const next = plan({ applied: first.applied, alwaysVisibleIds: ["a"], visible: null });
    expect(next.layers).toEqual({ a: { video: { layer: 2 } } });
  });

  it("receives a host's screen only while it is shared", () => {
    const first = plan({ visible: null });
    const sharing = plan({ visible: null, applied: first.applied, sharingIds: ["a"] });
    expect(sharing.tracks).toEqual({
      a: {
        setSubscribedTracks: { audio: true, video: true, screenVideo: true, screenAudio: true },
      },
    });
    expect(plan({ visible: null, applied: sharing.applied }).tracks).toEqual({ a: tracks(true) });
  });

  it("matches quality to the pixels shown", () => {
    expect(videoLayerForWidth(320)).toBe(0);
    expect(videoLayerForWidth(320, 2)).toBe(1);
    expect(videoLayerForWidth(700)).toBe(2);
  });
});
