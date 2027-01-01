import { createHmac, timingSafeEqual } from "node:crypto";

const DEFAULT_DAILY_BASE = "https://api.daily.co/v1";
const PRE_JOIN_WINDOW_SECONDS = 24 * 60 * 60;

export type DailyMediaPermission =
  boolean | Array<"video" | "audio" | "screenVideo" | "screenAudio">;
export type DailyAdminPermission = boolean | Array<"participants" | "streaming" | "transcription">;

export type DailyReceiveMediaPermission =
  | boolean
  | {
      video: boolean;
      audio: boolean;
      screenVideo: boolean;
      screenAudio: boolean;
      customVideo: Record<string, boolean>;
      customAudio: Record<string, boolean>;
    };

export type DailyCanReceivePermissions = {
  base?: DailyReceiveMediaPermission;
  byUserId?: Record<string, DailyReceiveMediaPermission>;
  byParticipantId?: Record<string, DailyReceiveMediaPermission>;
};

export type DailyParticipantPermissions = {
  hasPresence?: boolean;
  canSend?: DailyMediaPermission;
  canReceive?: DailyCanReceivePermissions;
  canAdmin?: DailyAdminPermission;
};

export type DailyRecordingSession = {
  id: string;
  roomName: string;
  status?: string;
  playbackUrl?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
};

function getDailyConfig() {
  const apiKey = process.env.DAILY_API_KEY;
  const baseUrl = process.env.DAILY_API_BASE || DEFAULT_DAILY_BASE;
  const webhookSecret = process.env.DAILY_WEBHOOK_SECRET;
  return { apiKey, baseUrl, webhookSecret };
}

function getDailyHeaders() {
  const { apiKey } = getDailyConfig();
  if (!apiKey) {
    throw new Error("DAILY_NOT_CONFIGURED");
  }
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
}

export function isDailyConfigured() {
  return Boolean(getDailyConfig().apiKey);
}

export async function createSessionRoom(
  sessionId: string,
  startsAtUtc: Date,
  endsAtUtc: Date,
  options?: { maxParticipants?: number; recording?: boolean; expiresAt?: Date }
) {
  const { baseUrl } = getDailyConfig();

  const roomName = `class-${sessionId}`;
  const exp = Math.floor(
    (options?.expiresAt?.getTime() ?? endsAtUtc.getTime() + 2 * 60 * 60 * 1000) / 1000
  );
  const nbf = Math.floor(startsAtUtc.getTime() / 1000) - PRE_JOIN_WINDOW_SECONDS;

  const response = await fetch(`${baseUrl}/rooms`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({
      name: roomName,
      privacy: "private",
      properties: {
        exp,
        nbf,
        ...(options?.recording ? { enable_recording: "cloud" } : {}),
        enable_knocking: true,
        ...(options?.maxParticipants
          ? { max_participants: Math.max(2, options.maxParticipants) }
          : {}),
      },
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    if (
      (response.status === 400 || response.status === 409) &&
      /already|exists|taken/i.test(text)
    ) {
      const existing = await fetch(`${baseUrl}/rooms/${roomName}`, {
        headers: getDailyHeaders(),
      });
      if (existing.ok) {
        const payload = (await existing.json()) as { name: string; url: string };
        if (options?.recording) await enableRoomRecording(payload.name);
        return { roomName: payload.name, roomUrl: payload.url };
      }
    }
    throw new Error(`DAILY_CREATE_ROOM_FAILED:${response.status}:${text}`);
  }

  const payload = (await response.json()) as { name: string; url: string };
  return {
    roomName: payload.name,
    roomUrl: payload.url,
  };
}

/** Changes how many people a room can hold. */
export async function resizeSessionRoom(roomName: string, maxParticipants: number) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({ properties: { max_participants: Math.max(2, maxParticipants) } }),
  });
  if (!response.ok) {
    throw new Error(`DAILY_RESIZE_ROOM_FAILED:${response.status}:${await response.text()}`);
  }
}

/** Lets a room that already exists be recorded. */
export async function enableRoomRecording(roomName: string) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({ properties: { enable_recording: "cloud" } }),
  });
  if (!response.ok) {
    throw new Error(`DAILY_ENABLE_RECORDING_FAILED:${response.status}:${await response.text()}`);
  }
}

/** Moves the times a room can be used, after its event is rescheduled. */
export async function updateSessionRoomTimes(roomName: string, startsAt: Date, expiresAt: Date) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({
      properties: {
        nbf: Math.floor(startsAt.getTime() / 1000) - PRE_JOIN_WINDOW_SECONDS,
        exp: Math.floor(expiresAt.getTime() / 1000),
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`DAILY_MOVE_ROOM_FAILED:${response.status}:${await response.text()}`);
  }
}

export async function ejectRoomParticipant(roomName: string, participantId: string) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}/eject`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({ ids: [participantId] }),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`DAILY_EJECT_PARTICIPANT_FAILED:${response.status}:${body}`);
  }
}

export async function createMeetingToken(params: {
  roomName: string;
  userId: string;
  userName: string;
  isOwner: boolean;
  expiresAt?: Date;
  ejectAtExpiry?: boolean;
  permissions?: DailyParticipantPermissions;
}) {
  const { baseUrl } = getDailyConfig();
  const exp = Math.floor((params.expiresAt?.getTime() || Date.now() + 4 * 60 * 60 * 1000) / 1000);

  const response = await fetch(`${baseUrl}/meeting-tokens`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({
      properties: {
        room_name: params.roomName,
        is_owner: params.isOwner,
        user_name: params.userName,
        user_id: params.userId,
        exp,
        ...(params.ejectAtExpiry ? { eject_at_token_exp: true } : {}),
        permissions: params.permissions,
      },
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DAILY_CREATE_TOKEN_FAILED:${response.status}:${text}`);
  }

  const payload = (await response.json()) as { token?: string };
  if (!payload.token) {
    throw new Error("DAILY_CREATE_TOKEN_MISSING");
  }

  return payload.token;
}

export async function updateRoomPermissions(params: {
  roomName: string;
  data: Record<string, DailyParticipantPermissions>;
}) {
  const { baseUrl } = getDailyConfig();

  const response = await fetch(`${baseUrl}/rooms/${params.roomName}/update-permissions`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({
      data: params.data,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DAILY_UPDATE_PERMISSIONS_FAILED:${response.status}:${text}`);
  }

  return response.json().catch(() => null);
}

/** Starts live captions. Daily sends them to everyone in the room and does not store them. */
export async function startRoomCaptions(roomName: string) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}/transcription/start`, {
    method: "POST",
    headers: getDailyHeaders(),
    // Speech is processed in the EU.
    body: JSON.stringify({ language: "en", punctuate: true, transcription_geo: "eu" }),
  });
  if (response.ok) return;
  const text = await response.text();
  // Already running, for example when a second host joins.
  if (response.status === 400 && /active stream/i.test(text)) return;
  throw new Error(`DAILY_START_CAPTIONS_FAILED:${response.status}:${text}`);
}

export async function stopRoomCaptions(roomName: string) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}/transcription/stop`, {
    method: "POST",
    headers: getDailyHeaders(),
  });
  if (!response.ok && response.status !== 404)
    throw new Error(`DAILY_STOP_CAPTIONS_FAILED:${response.status}:${await response.text()}`);
}

const WEBHOOK_MAX_AGE_MS = 60 * 60 * 1000;

function webhookTimestampMs(value: string) {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  // Daily does not document the unit, so accept seconds or milliseconds.
  return timestamp < 1e11 ? timestamp * 1000 : timestamp;
}

/** Checks Daily's signature: base64 HMAC-SHA256 of `timestamp.body`, keyed with the base64 secret. */
export function verifyDailyWebhookSignature(headers: Headers, rawBody: string, now = Date.now()) {
  const { webhookSecret } = getDailyConfig();
  const signature = headers.get("x-webhook-signature");
  const timestamp = headers.get("x-webhook-timestamp");
  if (!webhookSecret || !signature || !timestamp) return false;

  const sentAt = webhookTimestampMs(timestamp);
  if (sentAt === null || Math.abs(now - sentAt) > WEBHOOK_MAX_AGE_MS) return false;

  const key = Buffer.from(webhookSecret, "base64");
  if (!key.length) return false;
  const received = Buffer.from(signature, "base64");
  const matches = (body: string) => {
    const expected = createHmac("sha256", key).update(`${timestamp}.${body}`).digest();
    return expected.length === received.length && timingSafeEqual(expected, received);
  };
  if (matches(rawBody)) return true;
  // Daily signs the serialised event, which can differ from the delivered bytes in whitespace.
  try {
    return matches(JSON.stringify(JSON.parse(rawBody)));
  } catch {
    return false;
  }
}

/** People in the room now, according to Daily. `complete` is false if Daily listed only some. */
export async function listRoomParticipants(roomName: string) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}/presence`, {
    headers: getDailyHeaders(),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DAILY_ROOM_PRESENCE_FAILED:${response.status}:${text}`);
  }
  const payload = (await response.json()) as {
    total_count?: number;
    data?: Array<{ id?: string; userId?: string | null }>;
  };
  const data = payload.data || [];
  return {
    participants: data.flatMap((participant) =>
      participant.id ? [{ sessionId: participant.id, userId: participant.userId || null }] : []
    ),
    complete: data.length >= (payload.total_count ?? data.length),
  };
}

function normalizeDailyRecording(
  payload: Record<string, unknown>,
  roomName: string
): DailyRecordingSession {
  return {
    id:
      typeof payload.id === "string"
        ? payload.id
        : typeof payload.recordingId === "string"
          ? payload.recordingId
          : typeof payload.recording_id === "string"
            ? payload.recording_id
            : "",
    roomName,
    status: typeof payload.status === "string" ? payload.status : undefined,
    playbackUrl:
      typeof payload.playbackUrl === "string"
        ? payload.playbackUrl
        : typeof payload.playback_url === "string"
          ? payload.playback_url
          : typeof payload.url === "string"
            ? payload.url
            : null,
    startedAt:
      typeof payload.startedAt === "string"
        ? payload.startedAt
        : typeof payload.started_at === "string"
          ? payload.started_at
          : null,
    completedAt:
      typeof payload.completedAt === "string"
        ? payload.completedAt
        : typeof payload.completed_at === "string"
          ? payload.completed_at
          : null,
  };
}

export async function startRoomRecording(roomName: string) {
  const { baseUrl } = getDailyConfig();

  const response = await fetch(`${baseUrl}/rooms/${roomName}/recordings/start`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({
      type: "cloud",
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DAILY_START_RECORDING_FAILED:${response.status}:${text}`);
  }

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return normalizeDailyRecording(payload, roomName);
}

const DAILY_DEFAULT_RECORDING_SECONDS = 3 * 60 * 60;

/** Records hosts' cameras and screens with everyone's voice. Attendees' cameras and all names stay out. */
export async function startPresenterRecording(roomName: string, maxDurationSeconds: number) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(`${baseUrl}/rooms/${roomName}/recordings/start`, {
    method: "POST",
    headers: getDailyHeaders(),
    body: JSON.stringify({
      type: "cloud",
      width: 1280,
      height: 720,
      ...(maxDurationSeconds > DAILY_DEFAULT_RECORDING_SECONDS
        ? { maxDuration: Math.ceil(maxDurationSeconds) }
        : {}),
      layout: {
        preset: "custom",
        composition_id: "daily:baseline",
        composition_params: {
          mode: "dominant",
          "videoSettings.preferScreenshare": true,
          "videoSettings.omitPausedVideo": true,
          "videoSettings.omitAudioOnly": true,
          "videoSettings.showParticipantLabels": false,
        },
        participants: { video: ["owners"], audio: ["*"] },
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`DAILY_START_RECORDING_FAILED:${response.status}:${await response.text()}`);
  }
  const payload = (await response.json().catch(() => ({}))) as { recordingId?: string };
  return { recordingId: payload.recordingId || null };
}

export type DailyRecordingFile = {
  recordingId: string;
  status: string;
  startedAt: Date | null;
  durationSeconds: number | null;
};

/** Every recording Daily holds for a room, newest first. */
export async function listRoomRecordings(roomName: string): Promise<DailyRecordingFile[]> {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(
    `${baseUrl}/recordings?limit=100&room_name=${encodeURIComponent(roomName)}`,
    { headers: getDailyHeaders() }
  );
  if (!response.ok) {
    throw new Error(`DAILY_LIST_RECORDINGS_FAILED:${response.status}:${await response.text()}`);
  }
  const payload = (await response.json()) as {
    data?: Array<{ id: string; status?: string; start_ts?: number; duration?: number }>;
  };
  return (payload.data || []).map((item) => ({
    recordingId: item.id,
    status: item.status || "",
    startedAt: item.start_ts ? new Date(item.start_ts * 1000) : null,
    durationSeconds: item.duration ?? null,
  }));
}

/** A link to the video that stops working after `seconds`. */
export async function getRecordingLink(recordingId: string, seconds: number) {
  const { baseUrl } = getDailyConfig();
  const response = await fetch(
    `${baseUrl}/recordings/${recordingId}/access-link?valid_for_secs=${seconds}`,
    { headers: getDailyHeaders() }
  );
  if (!response.ok) {
    throw new Error(`DAILY_RECORDING_LINK_FAILED:${response.status}:${await response.text()}`);
  }
  const payload = (await response.json()) as { download_link?: string };
  if (!payload.download_link) throw new Error("DAILY_RECORDING_LINK_FAILED:missing");
  return payload.download_link;
}

export async function stopRoomRecording(roomName: string) {
  const { baseUrl } = getDailyConfig();

  const response = await fetch(`${baseUrl}/rooms/${roomName}/recordings/stop`, {
    method: "POST",
    headers: getDailyHeaders(),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DAILY_STOP_RECORDING_FAILED:${response.status}:${text}`);
  }

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return normalizeDailyRecording(payload, roomName);
}

export async function deleteRecording(recordingId: string) {
  const { baseUrl } = getDailyConfig();

  const response = await fetch(`${baseUrl}/recordings/${recordingId}`, {
    method: "DELETE",
    headers: getDailyHeaders(),
  });

  if (!response.ok && response.status !== 404) {
    const text = await response.text();
    throw new Error(`DAILY_DELETE_RECORDING_FAILED:${response.status}:${text}`);
  }

  return { deleted: response.status !== 404 };
}
