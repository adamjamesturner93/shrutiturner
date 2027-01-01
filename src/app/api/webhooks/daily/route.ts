import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyDailyWebhookSignature } from "@/lib/daily/service";
import { syncReplayAssetFromDailyWebhook } from "@/lib/replay/service";
import { recordRetreatAttendanceEvent } from "@/lib/retreats/live-service";
import { handleWorkshopRecordingEvent } from "@/lib/retreats/workshop-recording";

type DailyWebhookEvent = {
  type?: string;
  event_ts?: number;
  payload?: {
    room?: string;
    room_name?: string;
    user_id?: string;
    session_id?: string;
    owner?: boolean;
    joined_at?: number;
    recording_id?: string;
    status?: string;
    start_ts?: number;
    duration?: number;
    error_msg?: string;
  };
};

function fromSeconds(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? new Date(value * 1000)
    : undefined;
}

async function handleRecording(event: DailyWebhookEvent) {
  const payload = event.payload || {};
  // `recording.started` names no room, and the lifecycle route already records it.
  if (!payload.room_name) return false;
  const startedAt = fromSeconds(payload.start_ts);
  const completedAt =
    startedAt && typeof payload.duration === "number"
      ? new Date(startedAt.getTime() + payload.duration * 1000)
      : undefined;
  if (
    await handleWorkshopRecordingEvent({
      roomName: payload.room_name,
      recordingId: payload.recording_id || null,
      failed: event.type === "recording.error",
      startedAt: startedAt || null,
      durationSeconds: payload.duration ?? null,
      error: payload.error_msg || null,
    })
  )
    return true;
  await syncReplayAssetFromDailyWebhook({
    roomName: payload.room_name,
    recordingId: payload.recording_id || null,
    status: payload.status || event.type || null,
    startedAt: startedAt?.toISOString() || null,
    completedAt: completedAt?.toISOString() || null,
    payload: event as Record<string, unknown>,
  });
  return true;
}

async function handleAttendance(event: DailyWebhookEvent, type: "joined" | "left") {
  const payload = event.payload || {};
  // Hosts join as owners and are not attendees, even when they also hold a ticket.
  if (payload.owner || !payload.room || !payload.user_id || !payload.session_id) return false;
  const retreatDate = await db.retreatDate.findFirst({
    where: { dailyRoomName: payload.room },
    select: { id: true },
  });
  if (!retreatDate) return false;
  try {
    await recordRetreatAttendanceEvent({
      retreatDateId: retreatDate.id,
      userId: payload.user_id,
      type,
      dailySessionId: payload.session_id,
      occurredAt: fromSeconds(type === "joined" ? payload.joined_at : event.event_ts),
    });
  } catch (error) {
    // The person has no booking. Failing here would make Daily retry and then switch the webhook off.
    if (error instanceof Error && ["FORBIDDEN", "NOT_FOUND"].includes(error.message)) return false;
    throw error;
  }
  return true;
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    if (!verifyDailyWebhookSignature(request.headers, rawBody)) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const event = JSON.parse(rawBody) as DailyWebhookEvent;
    let handled = false;
    if (event.type?.startsWith("recording.")) handled = await handleRecording(event);
    else if (event.type === "participant.joined") handled = await handleAttendance(event, "joined");
    else if (event.type === "participant.left") handled = await handleAttendance(event, "left");

    return NextResponse.json(handled ? { ok: true } : { ignored: true });
  } catch (error) {
    console.error("POST /api/webhooks/daily failed", error);
    return NextResponse.json({ message: "Failed to process Daily webhook" }, { status: 500 });
  }
}
