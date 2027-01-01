"use client";

import { useEffect, useRef, useState } from "react";
import { selectClass } from "@/components/admin/workshop-files";
import { uploadWorkshopFile } from "@/components/admin/workshop-uploads";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage, requestJson } from "@/lib/api/request";
import { eventIsoToWallTime, eventWallTimeToIso } from "@/lib/retreats/event-time";
import { formatVideoTime } from "@/lib/retreats/replay-format";
import type { ReplayReviewDto } from "@/lib/retreats/workshop-replay";

type Video = ReplayReviewDto["videos"][number];
type Change = (body: object, done: string) => Promise<boolean>;

const VIDEO_STATUS: Record<Video["status"], string> = {
  processing: "Being prepared",
  ready: "Ready",
  failed: "Couldn’t be saved",
  deleting: "Being deleted",
};

function VideoCard({
  video,
  name,
  review,
  open,
  busy,
  day,
  onOpen,
  onDownload,
  change,
}: {
  video: Video;
  name: string;
  review: ReplayReviewDto;
  open: boolean;
  busy: boolean;
  day: (iso: string) => string;
  onOpen: () => void;
  onDownload: () => void;
  change: Change;
}) {
  const published = review.publishedVideoId === video.id;
  const ready = video.status === "ready";
  const replaces = Boolean(review.publishedVideoId) && !published;
  return (
    <li className={`space-y-3 p-4 ${published ? "bg-brand-accent/5" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-medium break-words">{name}</p>
          <p className="text-muted-foreground text-sm">
            {video.durationSeconds !== null ? `${formatVideoTime(video.durationSeconds)} long` : ""}
            {video.durationSeconds !== null && video.deletesAt ? " · " : ""}
            {video.deletesAt ? `kept until ${day(video.deletesAt)}` : ""}
          </p>
        </div>
        <Badge variant={published ? "default" : "outline"}>
          {published ? "Published" : VIDEO_STATUS[video.status]}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {ready && !published ? (
          <Button
            type="button"
            disabled={busy || !review.ended}
            onClick={() => {
              if (
                window.confirm(
                  replaces
                    ? `Replace the published replay with ${name}? Everyone keeps the same end date.`
                    : `Publish ${name}? Everyone who booked can watch it for ${review.accessDays} days, starting now.`
                )
              )
                void change(
                  { action: "publish", videoId: video.id },
                  replaces ? "Replay replaced." : "Replay published. No email is sent."
                );
            }}
          >
            {replaces ? "Replace the replay with this" : "Publish"}
          </Button>
        ) : null}
        {ready ? (
          <>
            <Button type="button" variant="outline" aria-expanded={open} onClick={onOpen}>
              {open ? "Close" : "Watch"}
              <span className="sr-only"> {name}</span>
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onDownload}>
              Download<span className="sr-only"> {name}</span>
            </Button>
          </>
        ) : null}
        {published ? (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  "Unpublish the replay? Nobody will be able to watch it. If you publish again, everyone’s viewing period starts again."
                )
              )
                void change({ action: "unpublish" }, "Replay unpublished.");
            }}
          >
            Unpublish
          </Button>
        ) : ready || video.status === "failed" ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Delete ${name}? This can’t be undone.`))
                void change({ action: "delete_video", videoId: video.id }, "Video deleted.");
            }}
          >
            Delete<span className="sr-only"> {name}</span>
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ChatReview({
  review,
  retreatId,
  seconds,
  busy,
  change,
  seek,
}: {
  review: ReplayReviewDto;
  retreatId: string;
  /** Where the video being watched has reached, or null when none is open. */
  seconds: number | null;
  busy: boolean;
  change: Change;
  seek: (seconds: number) => void;
}) {
  const { chat } = review;
  const [offset, setOffset] = useState(String(chat.offsetSeconds));
  useEffect(() => setOffset(String(chat.offsetSeconds)), [chat.offsetSeconds]);
  const save = (mode: string, offsetSeconds: number) =>
    void change({ action: "chat", mode, offsetSeconds }, "Chat settings saved.");
  if (!chat.available)
    return (
      <p className="text-muted-foreground text-sm">
        There’s no chat from this workshop to show with the replay.
      </p>
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <Label htmlFor="replay-chat-mode">Show the chat with the replay?</Label>
          <select
            id="replay-chat-mode"
            className={selectClass}
            value={chat.mode}
            disabled={busy}
            onChange={(event) => save(event.target.value, chat.offsetSeconds)}
          >
            <option value="hidden">Don’t show it</option>
            <option value="timed">Show each message at the time it was sent</option>
            <option value="transcript">Show it all as a list</option>
          </select>
        </div>
        {chat.mode === "timed" ? (
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              save(chat.mode, Math.round(Number(offset) || 0));
            }}
          >
            <div>
              <Label htmlFor="replay-chat-offset">Move the chat (seconds)</Label>
              <Input
                id="replay-chat-offset"
                type="number"
                min={-14400}
                max={14400}
                className="mt-1 h-11 w-36"
                value={offset}
                aria-describedby="replay-chat-offset-help"
                onChange={(event) => setOffset(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" className="h-11" disabled={busy}>
              Apply
            </Button>
          </form>
        ) : null}
      </div>
      {chat.mode === "timed" ? (
        <p id="replay-chat-offset-help" className="text-muted-foreground text-sm">
          If you cut 30 seconds from the start of the video, enter -30.
        </p>
      ) : null}
      {chat.mode !== "hidden" ? (
        <>
          <p className="text-muted-foreground text-sm">
            Hide anything personal. People watching don’t see names, and private questions are never
            included.
          </p>
          <ul
            tabIndex={0}
            aria-label="Chat messages"
            className="max-h-96 divide-y overflow-y-auto rounded-lg border text-sm"
          >
            {chat.messages.map((message) => (
              <li
                key={message.id}
                className={`flex items-start justify-between gap-3 p-3 ${
                  chat.mode === "timed" && seconds !== null && message.seconds > seconds
                    ? "bg-secondary/40"
                    : ""
                }`}
              >
                <div className="min-w-0">
                  <p className="text-muted-foreground">
                    {seconds === null ? (
                      formatVideoTime(message.seconds)
                    ) : (
                      <button
                        type="button"
                        className="underline underline-offset-4"
                        onClick={() => seek(message.seconds)}
                      >
                        <span className="sr-only">Go to </span>
                        {formatVideoTime(message.seconds)}
                      </button>
                    )}{" "}
                    · {message.sender}
                    {message.isHost ? " (host)" : ""}
                    {message.hidden ? " · hidden" : ""}
                  </p>
                  <p className={`break-words ${message.hidden ? "line-through" : ""}`}>
                    {message.text}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={message.hidden ? "ghost" : "outline"}
                  disabled={busy}
                  onClick={() =>
                    void change(
                      { action: "message", messageId: message.id, hidden: !message.hidden },
                      message.hidden ? "Message shown." : "Message hidden."
                    )
                  }
                >
                  {message.hidden ? "Show" : "Hide"}
                  <span className="sr-only"> message from {message.sender}</span>
                </Button>
              </li>
            ))}
          </ul>
          <Button asChild variant="outline">
            <a href={`/api/admin/retreats/${retreatId}/workshop-replay/chat`} download>
              Download the chat
            </a>
          </Button>
        </>
      ) : null}
    </div>
  );
}

function PersonalAccess({
  review,
  busy,
  day,
  change,
}: {
  review: ReplayReviewDto;
  busy: boolean;
  day: (iso: string) => string;
  change: Change;
}) {
  const [person, setPerson] = useState("");
  const [until, setUntil] = useState("");
  const extended = review.people.filter((item) => item.extendedUntil);
  const latest = review.deletesAt
    ? eventIsoToWallTime(review.deletesAt, review.timezone).slice(0, 10)
    : undefined;
  return (
    <div className="space-y-4">
      {extended.length ? (
        <ul className="divide-y rounded-lg border text-sm">
          {extended.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <span className="min-w-0 break-words">
                <span className="font-medium">{item.name}</span> · until {day(item.extendedUntil!)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void change(
                    { action: "extend", personId: item.id, until: null },
                    "Extra time removed."
                  )
                }
              >
                Remove<span className="sr-only"> extra time for {item.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            await change(
              {
                action: "extend",
                personId: person,
                until: eventWallTimeToIso(`${until}T23:59`, review.timezone),
              },
              "Extra time saved."
            )
          ) {
            setPerson("");
            setUntil("");
          }
        }}
      >
        <div className="min-w-0 flex-1 basis-56">
          <Label htmlFor="extend-person">Person</Label>
          <select
            id="extend-person"
            required
            className={selectClass}
            value={person}
            onChange={(event) => setPerson(event.target.value)}
          >
            <option value="">Choose someone</option>
            {review.people.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name === item.email ? item.email : `${item.name} (${item.email})`}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="extend-until">Can watch until the end of</Label>
          <Input
            id="extend-until"
            type="date"
            required
            max={latest}
            className="mt-1 h-11"
            value={until}
            onChange={(event) => setUntil(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" className="h-11" disabled={busy}>
          Give more time
        </Button>
      </form>
    </div>
  );
}

/** Checking, publishing and replacing one educational workshop's replay. */
export function WorkshopReplay({ retreatId }: { retreatId: string }) {
  const endpoint = `/api/admin/retreats/${retreatId}/workshop-replay`;
  const [review, setReview] = useState<ReplayReviewDto | null>(null);
  const [watching, setWatching] = useState<{ id: string; url: string } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const player = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const waiting = review?.videos.some((video) => video.status === "processing");
  useEffect(() => {
    let active = true;
    const load = () =>
      requestJson<ReplayReviewDto>(endpoint)
        .then((loaded) => active && setReview(loaded))
        .catch((loadError) => active && setError(errorMessage(loadError)));
    void load();
    const timer = waiting ? window.setInterval(() => void load(), 30_000) : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [endpoint, waiting]);

  const attempt = async (work: () => Promise<void>, done = "") => {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await work();
      setNotice(done);
      return true;
    } catch (workError) {
      setError(errorMessage(workError));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const change: Change = (body, done) =>
    attempt(
      async () => setReview(await requestJson<ReplayReviewDto>(endpoint, "PATCH", body)),
      done
    );
  const videoLink = async (id: string) =>
    (await requestJson<{ url: string }>(`${endpoint}/videos/${id}`)).url;

  if (!review)
    return (
      <section className="rounded-xl border p-5" aria-labelledby="replay-heading">
        <h2 id="replay-heading" className="text-2xl">
          Replay
        </h2>
        {error ? (
          <p role="alert" className="text-destructive mt-3 text-sm">
            {error}
          </p>
        ) : (
          <p role="status" className="mt-3 text-sm">
            Checking for recordings…
          </p>
        )}
      </section>
    );
  if (!review.isRecorded)
    return (
      <section className="rounded-xl border p-5" aria-labelledby="replay-heading">
        <h2 id="replay-heading" className="text-2xl">
          Replay
        </h2>
        <p className="text-muted-foreground mt-2">
          People are told this workshop won’t be recorded, so it has no replay.
        </p>
      </section>
    );

  const day = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: review.timezone }).format(
      new Date(iso)
    );
  const recordings = review.videos.filter((video) => !video.uploadedName);
  const nameOf = (video: Video) =>
    video.uploadedName ||
    (recordings.length > 1 ? `Recording part ${recordings.indexOf(video) + 1}` : "Recording");

  return (
    <section className="rounded-xl border p-5" aria-labelledby="replay-heading">
      <h2 id="replay-heading" className="text-2xl">
        Replay
      </h2>
      <p className="text-muted-foreground mt-2">
        {review.publishedVideoId && review.accessEndsAt
          ? `Published. People who booked can watch until ${day(review.accessEndsAt)}.`
          : `Watch the recording, then publish it. People who booked will have ${review.accessDays} days to watch.`}{" "}
        Videos are deleted after 12 months, and you’ll get an email first.
      </p>
      {review.recordingState === "failed" ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          Recording had a problem. Check that the videos below cover the whole workshop. If not,
          upload a replacement.
        </p>
      ) : null}
      {review.checkFailed ? (
        <p role="alert" className="text-destructive mt-4 text-sm">
          The recording service didn’t answer, so this list may be out of date.
        </p>
      ) : null}
      {review.videos.length ? (
        <ul className="mt-4 divide-y overflow-hidden rounded-lg border">
          {review.videos.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              name={nameOf(video)}
              review={review}
              open={watching?.id === video.id}
              busy={busy}
              day={day}
              onOpen={() => {
                if (watching?.id === video.id) return setWatching(null);
                void attempt(async () => {
                  setSeconds(0);
                  setWatching({ id: video.id, url: await videoLink(video.id) });
                });
              }}
              onDownload={() =>
                void attempt(async () => window.location.assign(await videoLink(video.id)))
              }
              change={change}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm">
          {review.ended
            ? "No recording was found. You can upload a video instead."
            : "Recordings will appear here once the workshop has started."}
        </p>
      )}
      {watching ? (
        <video
          ref={player}
          key={watching.id}
          src={watching.url}
          className="mt-4 aspect-video w-full rounded-xl bg-black"
          controls
          playsInline
          aria-label="Replay preview"
          onTimeUpdate={(event) => setSeconds(Math.floor(event.currentTarget.currentTime))}
          onError={() => {
            setWatching(null);
            setError("The video couldn’t be played. Try opening it again.");
          }}
        />
      ) : null}
      <p role="status" className="mt-3 text-sm empty:hidden">
        {notice}
      </p>
      {error ? (
        <p role="alert" className="text-destructive mt-3 text-sm">
          {error}
        </p>
      ) : null}
      {review.ended ? (
        <div className="mt-6 space-y-6 border-t pt-6">
          <div className="space-y-3">
            <h3 className="text-lg font-medium">Use an edited video</h3>
            <p id="replacement-help" className="text-muted-foreground text-sm">
              Download the recording, edit it, then upload the new version here as an MP4 (up to 5
              GB). It isn’t shown to anyone until you publish it.
            </p>
            {review.storageReady ? (
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1 basis-56">
                  <Label htmlFor="replacement-video">Choose a video</Label>
                  <Input
                    ref={input}
                    id="replacement-video"
                    type="file"
                    accept=".mp4"
                    className="mt-1 h-11"
                    disabled={progress !== null}
                    aria-describedby="replacement-help"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setProgress(0);
                      await attempt(async () => {
                        const fileId = await uploadWorkshopFile(
                          retreatId,
                          file,
                          "video",
                          setProgress
                        );
                        setReview(
                          await requestJson<ReplayReviewDto>(endpoint, "PATCH", {
                            action: "add_upload",
                            fileId,
                          })
                        );
                      }, "Video added. Watch it, then publish it when you’re happy.");
                      setProgress(null);
                      if (input.current) input.current.value = "";
                    }}
                  />
                </div>
                {progress !== null ? (
                  <p className="pb-3 text-sm">Uploading… {progress}%. Keep this page open.</p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm">
                File storage isn’t connected yet, so videos can’t be uploaded.
              </p>
            )}
          </div>
          <div className="space-y-3 border-t pt-6">
            <h3 className="text-lg font-medium">Chat</h3>
            <ChatReview
              review={review}
              retreatId={retreatId}
              seconds={watching ? seconds : null}
              busy={busy}
              change={change}
              seek={(target) => {
                if (player.current) player.current.currentTime = target;
              }}
            />
          </div>
          {review.publishedVideoId ? (
            <div className="space-y-3 border-t pt-6">
              <h3 className="text-lg font-medium">Give someone more time</h3>
              <PersonalAccess review={review} busy={busy} day={day} change={change} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
