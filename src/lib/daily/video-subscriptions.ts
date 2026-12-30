import type { DailyParticipantUpdateOptions } from "@daily-co/daily-js";

export type VisibleTiles = { ids: string[]; tileWidth: number } | null;
type VideoState = true | "staged";
type VideoLayer = 0 | 1 | 2;

// Daily's default desktop layers are 320, 640 and 1280 pixels wide.
export function videoLayerForWidth(width: number, pixelRatio = 1): VideoLayer {
  const pixels = width * Math.min(Math.max(pixelRatio, 1), 2);
  if (pixels <= 320) return 0;
  if (pixels <= 640) return 1;
  return 2;
}

/**
 * Works out which subscriptions changed. Everyone is always heard. Video is received only for tiles
 * on screen and staged for the rest, so changing gallery page stays quick. Until the gallery reports
 * what it shows, all video is received.
 */
export function planVideoSubscriptions(input: {
  participantIds: string[];
  alwaysVisibleIds: string[];
  /** Hosts sharing their screen. Nobody else's screen is ever received. */
  sharingIds?: string[];
  visible: VisibleTiles;
  pixelRatio?: number;
  applied: ReadonlyMap<string, string>;
}) {
  const visibleIds = input.visible && new Set(input.visible.ids);
  const alwaysVisible = new Set(input.alwaysVisibleIds);
  const sharing = new Set(input.sharingIds);
  const tileLayer = input.visible
    ? videoLayerForWidth(input.visible.tileWidth, input.pixelRatio)
    : 2;
  const next = new Map<string, string>();
  const tracks: Record<string, DailyParticipantUpdateOptions> = {};
  const layers: Record<string, { video: { layer: VideoLayer } }> = {};

  for (const id of input.participantIds) {
    const inGallery = !visibleIds || visibleIds.has(id);
    const video: VideoState = alwaysVisible.has(id) || inGallery ? true : "staged";
    const layer: VideoLayer = inGallery && !alwaysVisible.has(id) ? tileLayer : 2;
    const screen = sharing.has(id);
    const [appliedVideo, appliedLayer, appliedScreen] = (input.applied.get(id) || "").split(":");
    // Off-page tiles keep their last layer because no video is flowing.
    const nextLayer = video === "staged" ? appliedLayer || "2" : String(layer);
    if (appliedVideo !== String(video) || appliedScreen !== String(screen)) {
      tracks[id] = {
        setSubscribedTracks: { audio: true, video, screenVideo: screen, screenAudio: screen },
      };
    }
    if ((appliedLayer || "2") !== nextLayer) layers[id] = { video: { layer } };
    next.set(id, `${video}:${nextLayer}:${screen}`);
  }
  return { tracks, layers, applied: next };
}
