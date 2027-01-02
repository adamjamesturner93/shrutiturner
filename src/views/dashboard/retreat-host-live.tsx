"use client";

import { useLiveStatus } from "@/hooks/use-live-status";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { DashboardLayout } from "@/components/dashboard-layout";
import type { LiveTeaching } from "@/lib/retreats/educational-settings";
import { VideoRoom, type RecordingRequest } from "@/components/video/video-room";

type HostState = {
  retreatDateId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  capacity: number;
  registeredCount: number;
  roomState: "unprepared" | "prepared" | "started" | "ended";
  displayMode: "gallery" | "presenter";
  chatEnabled: boolean;
  isRecorded: boolean;
  peoplePerPage?: number | null;
  teaching?: LiveTeaching | null;
  recordingState: "idle" | "recording" | "stopped" | "failed";
  startsRecordingItself?: boolean;
};

export function DashboardRetreatHostLive({
  initialData: snapshot,
  returnHref = "/dashboard",
}: {
  initialData: HostState;
  returnHref?: string;
}) {
  const {
    data: initialData,
    error: statusError,
    setData,
    refresh,
  } = useLiveStatus(`/api/retreats/host/${snapshot.retreatDateId}/status`, snapshot);
  const roomState = initialData.roomState;
  const setRoomState = (roomState: HostState["roomState"]) =>
    setData((current) => ({ ...current, roomState }));
  const router = useRouter();
  const lifecycle = async (action: string, options?: RecordingRequest) => {
    const response = await fetch(`/api/retreats/host/${initialData.retreatDateId}/lifecycle`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...options }),
    });
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    if (!response.ok) throw new Error(payload?.message || "Unable to update session.");
    return payload;
  };
  if (roomState === "ended") {
    return (
      <DashboardLayout title="Online retreat">
        <div className="mx-auto max-w-xl py-16 text-center">
          <h1 className="text-3xl">Session ended</h1>
          <p className="text-muted-foreground mt-3">
            The workshop has finished. You can review attendance and session details from the event
            page.
          </p>
          <Link className="mt-4 inline-block underline" href={returnHref}>
            Back to event
          </Link>
        </div>
      </DashboardLayout>
    );
  }
  return (
    <>
      {statusError && (
        <p role="status" className="fixed top-0 z-110 bg-amber-100 p-2 text-amber-950">
          Reconnecting to workshop status…
        </p>
      )}
      <VideoRoom
        sessionId={initialData.retreatDateId}
        roomTokenEndpoint={`/api/retreats/host/${initialData.retreatDateId}/room-token`}
        attendanceEndpoint={null}
        chatEndpoint={`/api/retreats/live/${initialData.retreatDateId}/chat`}
        displayModeEndpoint={`/api/retreats/host/${initialData.retreatDateId}/display-mode`}
        moderationEndpoint={`/api/retreats/host/${initialData.retreatDateId}/moderation`}
        mode="retreat"
        isInstructor
        className={initialData.title}
        classTime={new Date(initialData.startsAt).toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: initialData.timezone,
        })}
        classDuration={`${Math.max(1, Math.round((new Date(initialData.endsAt).getTime() - new Date(initialData.startsAt).getTime()) / 60000))} min`}
        registeredCount={initialData.registeredCount}
        initialCommunityMode={initialData.displayMode === "gallery"}
        initialRecording={initialData.recordingState === "recording"}
        isRecorded={initialData.isRecorded}
        chatEnabled={initialData.chatEnabled}
        peoplePerPage={initialData.peoplePerPage}
        teaching={initialData.teaching}
        teachingEndpoint={`/api/retreats/host/${initialData.retreatDateId}/teaching`}
        questionsEndpoint={`/api/retreats/live/${initialData.retreatDateId}/questions`}
        onSetChatOpen={async (open) => {
          await lifecycle(open ? "enable_chat" : "disable_chat");
        }}
        onStatusChanged={refresh}
        onLeave={(reason) => {
          if (reason === "ended") {
            setRoomState("ended");
            return;
          }
          router.push(returnHref);
          router.refresh();
        }}
        onStartSession={
          roomState !== "started"
            ? async () => {
                await lifecycle("start");
                setRoomState("started");
              }
            : undefined
        }
        onEndSession={
          roomState === "started"
            ? async () => {
                await lifecycle("end");
              }
            : undefined
        }
        onStartRecording={
          initialData.isRecorded && roomState === "started"
            ? async (request) => {
                await lifecycle("start_recording", request);
                // Another host may have stopped it, so show what the server says.
                if (request) await refresh();
              }
            : undefined
        }
        autoRecord={initialData.startsRecordingItself && initialData.recordingState === "idle"}
        onStopRecording={
          initialData.isRecorded && roomState === "started"
            ? async () => void (await lifecycle("stop_recording"))
            : undefined
        }
      />
    </>
  );
}
