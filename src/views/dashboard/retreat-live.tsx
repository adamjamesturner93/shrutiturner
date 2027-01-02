"use client";

import { retreatRoomExpiresAt } from "@/lib/retreats/live-window";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CalendarDays, Video, LoaderCircle } from "lucide-react";
import { DashboardLayout } from "@/components/dashboard-layout";
import { Button } from "@/components/ui/button";
import { PreJoinLobby } from "@/components/video/pre-join-lobby";
import { useLiveStatus } from "@/hooks/use-live-status";
import { LocalMediaPreview } from "@/components/video/local-media-preview";
import { WorkshopLibrary } from "@/components/workshop-library";
import { AttendeeQuestionList } from "@/components/workshop-questions";
import { useWorkshopQuestions } from "@/hooks/use-workshop-questions";
import type { LiveTeaching } from "@/lib/retreats/educational-settings";
import { VideoRoom } from "@/components/video/video-room";

export type RetreatLiveLanding = {
  bookingId: string;
  retreatDateId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  joinClosesAt?: string;
  timezone: string;
  capacity: number;
  state:
    | "registration_incomplete"
    | "cancelled"
    | "scheduled"
    | "waiting_room"
    | "pre_join"
    | "live"
    | "ended"
    | "replay_available";
  roomState: "unprepared" | "prepared" | "started" | "ended";
  displayMode: "gallery" | "presenter";
  displayVersion: number;
  focusedPresenterUserId: string | null;
  chatEnabled: boolean;
  isRecorded: boolean;
  /** Set only for educational workshops. */
  recordingState?: "idle" | "recording" | "stopped" | "failed" | null;
  peoplePerPage?: number | null;
  teaching?: LiveTeaching | null;
  exerciseChecks?: boolean;
  recordingNotice: string | null;
  retentionNotice: string | null;
  defaultMicMuted: boolean;
  defaultCameraOff: boolean;
  registrationIncomplete: boolean;
  exerciseClearance?: { required: boolean; status: string; canExercise: boolean } | null;
  setupMissing: string[];
  requiredAcceptances: Array<{ type: string }>;
  replayAssetId: string | null;
};

function formatDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
    timeZoneName: "short",
  }).format(new Date(value));
}

function durationLabel(start: string, end: string) {
  const minutes = Math.max(
    1,
    Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000)
  );
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} hr ${minutes % 60 || ""}`.trim()
    : `${minutes} min`;
}

function StateCard({
  title,
  body,
  exerciseChecks,
  children,
}: {
  title: string;
  body: string;
  /** False for a talk, which needs no exercise waiver. */
  exerciseChecks?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <DashboardLayout title="Online retreat" handlesLegalAgreements={exerciseChecks === false}>
      <main className="mx-auto max-w-2xl py-12">
        <div className="marketing-panel rounded-[1.75rem] p-7 text-center md:p-10">
          <div className="bg-brand-accent/10 text-brand-accent mx-auto flex h-14 w-14 items-center justify-center rounded-full">
            <Video className="h-6 w-6" />
          </div>
          <h1 className="mt-5 text-3xl">{title}</h1>
          <p className="text-muted-foreground mx-auto mt-3 max-w-xl leading-relaxed">{body}</p>
          {children ? (
            <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>
          ) : null}
        </div>
      </main>
    </DashboardLayout>
  );
}

function RetreatReplay({
  assetId,
  title,
  exerciseChecks,
}: {
  assetId: string;
  title: string;
  exerciseChecks?: boolean;
}) {
  const [playbackUrl, setPlaybackUrl] = useState("");
  const [error, setError] = useState("");
  const load = async () => {
    setError("");
    const response = await fetch(`/api/me/replays/${assetId}`, { cache: "no-store" });
    const payload = (await response.json().catch(() => null)) as {
      playbackUrl?: string;
      message?: string;
    } | null;
    if (!response.ok || !payload?.playbackUrl) {
      setError(payload?.message || "Replay is not available.");
      return;
    }
    setPlaybackUrl(payload.playbackUrl);
  };
  return (
    <StateCard
      exerciseChecks={exerciseChecks}
      title={`${title} replay`}
      body="Your replay is ready and available until the expiry shown in your retreat details."
    >
      {playbackUrl ? (
        <video className="mt-4 w-full rounded-xl bg-black" controls src={playbackUrl} />
      ) : (
        <Button onClick={() => void load()}>Play replay</Button>
      )}
      {error ? (
        <p className="w-full text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </StateCard>
  );
}

function EndedQuestions({ retreatDateId }: { retreatDateId: string }) {
  const { questions } = useWorkshopQuestions(`/api/retreats/live/${retreatDateId}/questions`);
  if (!questions?.length) return null;
  return (
    <section aria-labelledby="workshop-questions" className="mt-6 w-full text-left">
      <h2 id="workshop-questions" className="mb-3 text-xl">
        Questions and answers
      </h2>
      <AttendeeQuestionList questions={questions} />
    </section>
  );
}

export function DashboardRetreatLive({
  initialData: snapshot,
}: {
  initialData: RetreatLiveLanding;
}) {
  const router = useRouter();
  const [entered, setEntered] = useState(false);
  const {
    data: initialData,
    error: statusError,
    refresh,
  } = useLiveStatus(
    `/api/retreats/bookings/${snapshot.bookingId}/live-state`,
    snapshot,
    // Once inside, the room itself reports changes and this is only a fallback.
    (data) => (entered && data.roomState === "started" ? 20_000 : 5_000)
  );
  const [initialMuted, setInitialMuted] = useState(initialData.defaultMicMuted);
  const [initialCameraOn, setInitialCameraOn] = useState(!initialData.defaultCameraOff);

  const deadline = (
    initialData.joinClosesAt
      ? new Date(initialData.joinClosesAt)
      : retreatRoomExpiresAt(new Date(initialData.endsAt))
  ).getTime();
  const [expired, setExpired] = useState(() => Date.now() >= deadline);
  useEffect(() => {
    const update = () => setExpired(Date.now() >= deadline);
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [deadline, entered]);
  const state =
    expired && !["cancelled", "replay_available"].includes(initialData.state)
      ? "ended"
      : initialData.state;

  if (
    state !== "ended" &&
    state !== "cancelled" &&
    initialData.exerciseClearance?.required &&
    !initialData.exerciseClearance.canExercise
  ) {
    const incomplete = initialData.exerciseClearance.status === "pending_confirmation";
    return (
      <StateCard
        exerciseChecks={initialData.exerciseChecks}
        title={
          incomplete
            ? "Complete your health check before training."
            : "Your health information is waiting for review."
        }
        body="You can review the event information while exercise access is being confirmed."
      >
        <Button asChild>
          <Link href={`/dashboard/events/${initialData.bookingId}/onboarding`}>
            {incomplete ? "Confirm health information" : "View health confirmation"}
          </Link>
        </Button>
      </StateCard>
    );
  }
  if (state === "registration_incomplete") {
    return (
      <StateCard
        exerciseChecks={initialData.exerciseChecks}
        title="Finish your retreat registration"
        body={
          initialData.exerciseChecks === false
            ? "Before joining, check your name and accept the current terms."
            : "Before joining, complete the workshop setup checklist for your account, health profile and current agreements."
        }
      >
        <Button asChild>
          <Link href={`/dashboard/retreats/${initialData.bookingId}/setup`}>
            Finish workshop setup
          </Link>
        </Button>
      </StateCard>
    );
  }
  if (state === "cancelled") {
    return (
      <StateCard
        exerciseChecks={initialData.exerciseChecks}
        title="This workshop has been cancelled"
        body="The room and replay are no longer available. The purchaser will receive refund updates by email."
      >
        <Button variant="outline" asChild>
          <Link href="/contact">Contact Shruti</Link>
        </Button>
      </StateCard>
    );
  }
  if (state === "replay_available" && initialData.replayAssetId) {
    return (
      <RetreatReplay
        exerciseChecks={initialData.exerciseChecks}
        assetId={initialData.replayAssetId}
        title={initialData.title}
      />
    );
  }
  if (state === "ended") {
    return (
      <StateCard
        exerciseChecks={initialData.exerciseChecks}
        title={`${initialData.title} has ended`}
        body={
          initialData.teaching
            ? "Thank you for joining. Your replay and files are below, and in your booking."
            : initialData.isRecorded
              ? "Live joining is now closed. If a replay is made available, you’ll be able to watch it here."
              : "Live joining is now closed. You can still view your booking details in My Studio."
        }
      >
        <Button asChild>
          <Link href={`/dashboard/retreats/${initialData.bookingId}`}>View booking</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/dashboard/events">Back to events</Link>
        </Button>
        {initialData.teaching ? (
          <div className="mt-4 w-full">
            <WorkshopLibrary bookingId={initialData.bookingId} />
          </div>
        ) : null}
        {initialData.teaching?.questions ? (
          <EndedQuestions retreatDateId={initialData.retreatDateId} />
        ) : null}
      </StateCard>
    );
  }
  if (state === "scheduled") {
    return (
      <StateCard
        exerciseChecks={initialData.exerciseChecks}
        title={initialData.title}
        body={`Your secure room opens closer to ${formatDateTime(initialData.startsAt, initialData.timezone)}.`}
      >
        <Button variant="outline" asChild>
          <a href={`/api/retreats/bookings/${initialData.bookingId}/calendar`}>
            <CalendarDays className="mr-2 h-4 w-4" />
            Add to calendar
          </a>
        </Button>
      </StateCard>
    );
  }
  if (entered && initialData.roomState !== "started") {
    return (
      <StateCard
        exerciseChecks={initialData.exerciseChecks}
        title="Waiting for the workshop to start"
        body="You’re in the right place. Your host will welcome you shortly. This page will update automatically when the workshop begins."
      >
        <div className="w-full space-y-4">
          <p className="font-medium">{initialData.title}</p>
          <p className="text-muted-foreground text-sm">
            {formatDateTime(initialData.startsAt, initialData.timezone)}
          </p>
          <div role="status" aria-live="polite" className="flex items-center justify-center gap-2">
            <LoaderCircle aria-hidden="true" className="h-5 w-5 motion-safe:animate-spin" />
            {statusError ? "Reconnecting to your workshop…" : "Waiting for your host"}
          </div>
          <div className="mx-auto max-w-sm overflow-hidden rounded-xl">
            <LocalMediaPreview cameraEnabled={initialCameraOn} micEnabled={!initialMuted} />
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            {initialData.teaching ? null : (
              <Button variant="outline" onClick={() => setInitialMuted((value) => !value)}>
                {initialMuted ? "Unmute" : "Mute"}
              </Button>
            )}
            <Button variant="outline" onClick={() => setInitialCameraOn((value) => !value)}>
              {initialCameraOn ? "Stop video" : "Start video"}
            </Button>
            {statusError && <Button onClick={() => void refresh()}>Retry</Button>}
            <Button
              variant="outline"
              onClick={() => router.push(`/dashboard/retreats/${initialData.bookingId}`)}
            >
              Leave
            </Button>
          </div>
        </div>
      </StateCard>
    );
  }
  if (entered) {
    return (
      <VideoRoom
        sessionId={initialData.bookingId}
        roomTokenEndpoint={`/api/retreats/bookings/${initialData.bookingId}/room-token`}
        attendanceEndpoint={`/api/retreats/bookings/${initialData.bookingId}/attendance`}
        chatEndpoint={`/api/retreats/live/${initialData.retreatDateId}/chat`}
        mode="retreat"
        isInstructor={false}
        className={initialData.title}
        classTime={formatDateTime(initialData.startsAt, initialData.timezone)}
        classDuration={durationLabel(initialData.startsAt, initialData.endsAt)}
        registeredCount={initialData.capacity}
        initialMuted={initialMuted}
        initialCameraOn={initialCameraOn}
        initialCommunityMode={initialData.displayMode === "gallery"}
        isRecorded={initialData.isRecorded}
        initialRecording={initialData.recordingState === "recording"}
        chatEnabled={initialData.chatEnabled}
        peoplePerPage={initialData.peoplePerPage}
        teaching={initialData.teaching}
        questionsEndpoint={`/api/retreats/live/${initialData.retreatDateId}/questions`}
        onStatusChanged={refresh}
        onLeave={() => setEntered(false)}
      />
    );
  }
  return (
    <PreJoinLobby
      className={initialData.title}
      classTime={formatDateTime(initialData.startsAt, initialData.timezone)}
      classDuration={durationLabel(initialData.startsAt, initialData.endsAt)}
      classLevel="Accessible options provided"
      instructor="Retreat host"
      equipment={["A quiet space", "Water", "Any retreat materials shared in advance"]}
      registeredCount={initialData.capacity}
      maxSpaces={initialData.capacity}
      mode="retreat"
      defaultMicMuted={initialData.defaultMicMuted}
      defaultCameraOff={initialData.defaultCameraOff}
      isRecorded={initialData.isRecorded}
      recordsVoices={Boolean(initialData.teaching)}
      takesQuestions={initialData.teaching?.questions}
      chatEnabled={initialData.chatEnabled}
      joinsMuted={Boolean(initialData.teaching)}
      includesExercise={!initialData.teaching || initialData.exerciseChecks !== false}
      onJoin={(settings) => {
        if (Date.now() >= deadline) {
          setExpired(true);
          router.refresh();
          return;
        }
        setInitialMuted(settings.isMuted);
        setInitialCameraOn(settings.isCameraOn);
        setEntered(true);
      }}
      onBack={() => router.push(`/dashboard/retreats/${initialData.bookingId}`)}
    />
  );
}
