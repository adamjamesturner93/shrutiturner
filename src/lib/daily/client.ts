import type { DailyCall, DailyParticipant as DailyLibraryParticipant } from "@daily-co/daily-js";

const DEVICE_SETTINGS_KEY = "video-device-settings";

export type SavedDeviceSettings = {
  cameraId: string;
  micId: string;
  speakerId: string;
};

export type DailyParticipant = DailyLibraryParticipant;
export type DailyCallObject = DailyCall;

type DailyCreateCallObjectOptions = {
  allowMultipleCallInstances?: boolean;
};

let activeCallObject: DailyCallObject | null = null;
let callLifecyclePromise: Promise<void> = Promise.resolve();
const releasingCallObjects = new WeakSet<DailyCallObject>();

export function loadSavedDeviceSettings(): SavedDeviceSettings {
  if (typeof window === "undefined") {
    return { cameraId: "", micId: "", speakerId: "" };
  }

  try {
    const saved = window.localStorage.getItem(DEVICE_SETTINGS_KEY);
    if (!saved) return { cameraId: "", micId: "", speakerId: "" };
    const parsed = JSON.parse(saved) as Partial<SavedDeviceSettings>;
    return {
      cameraId: parsed.cameraId || "",
      micId: parsed.micId || "",
      speakerId: parsed.speakerId || "",
    };
  } catch {
    return { cameraId: "", micId: "", speakerId: "" };
  }
}

export function saveDeviceSettings(settings: SavedDeviceSettings) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(settings));
}

export function stopMediaStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

export async function getPreviewStream(
  settings: SavedDeviceSettings,
  options?: { camera?: boolean; mic?: boolean }
) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("MEDIA_DEVICES_UNSUPPORTED");
  }

  const constraints: MediaStreamConstraints = {
    audio:
      options?.mic === false
        ? false
        : {
            deviceId: settings.micId ? { exact: settings.micId } : undefined,
          },
    video:
      options?.camera === false
        ? false
        : {
            deviceId: settings.cameraId ? { exact: settings.cameraId } : undefined,
          },
  };

  return navigator.mediaDevices.getUserMedia(constraints);
}

export async function listMediaDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  return navigator.mediaDevices.enumerateDevices();
}

// Loaded only when someone enters a room, so other pages never download it.
async function loadDaily() {
  return (await import("@daily-co/daily-js")).default;
}

async function releaseCallObjectInternally(callObject: DailyCallObject) {
  if (releasingCallObjects.has(callObject)) {
    return;
  }

  releasingCallObjects.add(callObject);
  try {
    await callObject.leave().catch(() => undefined);
  } finally {
    await callObject.destroy();
    if (activeCallObject === callObject) {
      activeCallObject = null;
    }
  }
}

// Serialize creation as well as teardown: overlapping mounts must never create two calls.
export function createManagedCallObject(properties?: DailyCreateCallObjectOptions) {
  const operation = callLifecyclePromise.then(async () => {
    const daily = await loadDaily();
    if (activeCallObject) await releaseCallObjectInternally(activeCallObject);
    const callObject = daily.createCallObject(properties);
    activeCallObject = callObject;
    return callObject;
  });
  callLifecyclePromise = operation.then(
    () => undefined,
    () => undefined
  );
  return operation;
}

export function releaseManagedCallObject(callObject: DailyCallObject | null) {
  if (!callObject) return callLifecyclePromise;
  const operation = callLifecyclePromise.then(() => releaseCallObjectInternally(callObject));
  callLifecyclePromise = operation.catch(() => undefined);
  return operation;
}

export function attachTrack(
  element: HTMLMediaElement | null,
  track: MediaStreamTrack | null | undefined,
  muted = false
) {
  if (!element) return;
  element.muted = muted;

  if (!track) {
    element.srcObject = null;
    return;
  }

  const stream = new MediaStream([track]);
  element.srcObject = stream;
  void element.play().catch(() => undefined);
}
