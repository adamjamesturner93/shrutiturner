"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage, requestJson } from "@/lib/api/request";
import { formatFileSize, formatVideoTime } from "@/lib/retreats/replay-format";
import type { MemberReplayDto, WorkshopLibraryDto } from "@/lib/retreats/workshop-replay";

function ReplayPlayer({ bookingId, title }: { bookingId: string; title: string }) {
  const [replay, setReplay] = useState<MemberReplayDto | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const resumeAt = useRef(0);
  const renewed = useRef(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setReplay(await requestJson<MemberReplayDto>(`/api/me/workshops/${bookingId}/replay`));
    } catch (loadError) {
      setReplay(null);
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  };

  if (!replay)
    return (
      <div className="space-y-3">
        <Button type="button" onClick={() => void load()} disabled={loading}>
          <Play aria-hidden="true" className="mr-2 h-4 w-4" />
          {loading ? "Opening replay…" : error ? "Try again" : "Watch replay"}
        </Button>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
      </div>
    );

  const timed = replay.chatMode === "timed";
  const chat = timed ? replay.chat.filter((message) => message.seconds <= seconds) : replay.chat;
  return (
    <div className="space-y-4">
      <video
        ref={video}
        className="aspect-video w-full rounded-xl bg-black"
        controls
        playsInline
        preload="metadata"
        aria-label={`${title} replay`}
        src={replay.url}
        onLoadedMetadata={(event) => {
          if (resumeAt.current) event.currentTarget.currentTime = resumeAt.current;
        }}
        onPlaying={() => {
          renewed.current = false;
        }}
        onTimeUpdate={(event) => {
          resumeAt.current = event.currentTarget.currentTime;
          const second = Math.floor(event.currentTarget.currentTime);
          if (timed && second !== seconds) setSeconds(second);
        }}
        onError={() => {
          // A new link is already on its way.
          if (loading) return;
          // The link stops working after a few hours. Get another and carry on from the same place.
          if (renewed.current) {
            setReplay(null);
            setError("The replay stopped. Check your connection and try again.");
            return;
          }
          renewed.current = true;
          void load();
        }}
      />
      {replay.chat.length ? (
        <section aria-label="Workshop chat" className="bg-secondary/30 rounded-xl p-4">
          <h3 className="text-base font-medium">Chat from the workshop</h3>
          {timed ? (
            <p className="text-muted-foreground text-sm">
              Messages appear at the point they were sent.
            </p>
          ) : null}
          {/* Scrolls by keyboard too. */}
          <ul
            tabIndex={0}
            aria-label="Chat messages"
            className="mt-3 max-h-80 space-y-3 overflow-y-auto text-sm"
          >
            {chat.map((message) => (
              <li key={message.id} className="break-words">
                <span className="text-muted-foreground">
                  {formatVideoTime(message.seconds)} · {message.isHost ? "Host" : "Attendee"}
                </span>
                <br />
                {message.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function replayText(replay: WorkshopLibraryDto["replay"], ended: boolean, timezone: string) {
  const until = replay.until
    ? new Intl.DateTimeFormat("en-GB", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: timezone,
      }).format(new Date(replay.until))
    : null;
  switch (replay.status) {
    case "none":
      return ended
        ? "This workshop wasn’t recorded, so there’s no replay."
        : "This workshop won’t be recorded, so there’ll be no replay.";
    case "coming":
      return ended
        ? `Shruti is checking the recording. You’ll have ${replay.accessDays} days to watch it once it’s ready.`
        : `The replay will appear here after the workshop. You’ll have ${replay.accessDays} days to watch it.`;
    case "available":
      return `Watch as often as you like until ${until}.`;
    case "ended":
      return "The replay is no longer available. You can still open any files below.";
  }
}

/** The replay and files for one booking. Loads them itself unless the page already has them. */
export function WorkshopLibrary({
  bookingId,
  initial = null,
}: {
  bookingId: string;
  initial?: WorkshopLibraryDto | null;
}) {
  const [library, setLibrary] = useState(initial);
  const [error, setError] = useState("");
  useEffect(() => {
    if (initial) return;
    let active = true;
    requestJson<WorkshopLibraryDto>(`/api/me/workshops/${bookingId}`)
      .then((data) => active && setLibrary(data))
      .catch((loadError) => active && setError(errorMessage(loadError)));
    return () => {
      active = false;
    };
  }, [bookingId, initial]);

  if (!library)
    return error ? (
      <p role="alert" className="text-destructive text-sm">
        {error}
      </p>
    ) : (
      <p role="status">Loading your replay and files…</p>
    );
  const { replay, files, ended, timezone, title } = library;
  return (
    <div className="space-y-8 text-left">
      <section aria-labelledby="workshop-replay" className="space-y-3">
        <h2 id="workshop-replay" className="scroll-mt-24 text-base font-medium">
          Replay
        </h2>
        <p className="text-muted-foreground text-sm">{replayText(replay, ended, timezone)}</p>
        {replay.status === "available" ? (
          <ReplayPlayer bookingId={bookingId} title={title} />
        ) : null}
      </section>
      <section aria-labelledby="workshop-files" className="space-y-3">
        <h2 id="workshop-files" className="text-base font-medium">
          Files
        </h2>
        {files.length ? (
          <ul className="divide-y rounded-xl border">
            {files.map((file) => (
              <li key={file.id}>
                <a
                  href={`/api/me/workshops/${bookingId}/files/${file.id}`}
                  target="_blank"
                  rel="noopener"
                  className="hover:bg-secondary/40 flex min-h-11 items-center justify-between gap-4 p-4"
                >
                  <span className="min-w-0">
                    <span className="block font-medium break-words">{file.title}</span>
                    <span className="text-muted-foreground block text-sm break-words">
                      {file.fileName}
                      {file.sizeBytes ? ` · ${formatFileSize(file.sizeBytes)}` : ""}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </span>
                  </span>
                  <Download aria-hidden="true" className="text-brand-accent h-5 w-5 shrink-0" />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            {ended ? "There are no files to open." : "Any files Shruti shares will appear here."}
          </p>
        )}
      </section>
    </div>
  );
}
