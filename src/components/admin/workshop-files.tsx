"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { uploadWorkshopFile } from "@/components/admin/workshop-uploads";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage, requestJson } from "@/lib/api/request";
import { eventIsoToWallTime, eventWallTimeToIso } from "@/lib/retreats/event-time";
import { formatFileSize } from "@/lib/retreats/replay-format";
import type { WorkshopFilesDto } from "@/lib/retreats/workshop-files";

type WorkshopFile = WorkshopFilesDto["files"][number];
export const selectClass =
  "border-input bg-background mt-1 block h-11 w-full rounded-md border px-3 text-sm";

const RULES: Array<{ value: WorkshopFile["release"]; label: string }> = [
  { value: "manual", label: "When I share it" },
  { value: "at_booking", label: "As soon as they book" },
  { value: "scheduled", label: "At a set time" },
  { value: "after_event", label: "After the workshop" },
];

function FileRow({
  file,
  first,
  last,
  busy,
  timezone,
  endpoint,
  run,
}: {
  file: WorkshopFile;
  first: boolean;
  last: boolean;
  busy: boolean;
  timezone: string;
  endpoint: string;
  run: (method: "PATCH" | "DELETE", path: string, body: object | undefined, done: string) => void;
}) {
  const [rule, setRule] = useState(file.release);
  const [at, setAt] = useState(file.releaseAt ? eventIsoToWallTime(file.releaseAt, timezone) : "");
  useEffect(() => setRule(file.release), [file.release]);
  const save = (body: object, done: string) => run("PATCH", file.id, body, done);
  return (
    <li className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-medium break-words">{file.title}</p>
          <p className="text-muted-foreground text-sm break-words">
            {file.fileName}
            {file.sizeBytes ? ` · ${formatFileSize(file.sizeBytes)}` : ""}
          </p>
        </div>
        <Badge variant={file.released ? "default" : "outline"}>
          {file.released ? "People can open this" : "Hidden for now"}
        </Badge>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <Label htmlFor={`release-${file.id}`}>When can people open it?</Label>
          <select
            id={`release-${file.id}`}
            className={selectClass}
            value={rule}
            disabled={busy}
            onChange={(event) => {
              const release = event.target.value as WorkshopFile["release"];
              setRule(release);
              if (release !== "scheduled") save({ release }, "Saved.");
            }}
          >
            {RULES.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {rule === "scheduled" ? (
          <>
            <div className="min-w-0 flex-1 basis-56">
              <Label htmlFor={`release-at-${file.id}`}>Date and time ({timezone})</Label>
              <Input
                id={`release-at-${file.id}`}
                type="datetime-local"
                className="mt-1 h-11"
                value={at}
                onChange={(event) => setAt(event.target.value)}
              />
            </div>
            <Button
              type="button"
              className="h-11"
              disabled={busy || !at}
              onClick={() =>
                save(
                  { release: "scheduled", releaseAt: eventWallTimeToIso(at, timezone) },
                  "Release time saved."
                )
              }
            >
              Save time
            </Button>
          </>
        ) : null}
        {rule === "manual" && file.release === "manual" ? (
          <Button
            type="button"
            className="h-11"
            variant={file.released ? "outline" : "default"}
            disabled={busy}
            onClick={() =>
              save(
                { releaseAt: file.released ? null : new Date().toISOString() },
                file.released ? "File hidden." : "File shared."
              )
            }
          >
            {file.released ? "Hide again" : "Share now"}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1 text-sm">
        <Button asChild size="sm" variant="ghost">
          <a href={`${endpoint}/${file.id}`} target="_blank" rel="noopener">
            Open<span className="sr-only"> {file.title} in a new tab</span>
          </a>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy || first}
          aria-label={`Move ${file.title} up`}
          onClick={() => save({ move: "up" }, "Order saved.")}
        >
          <ArrowUp aria-hidden="true" className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy || last}
          aria-label={`Move ${file.title} down`}
          onClick={() => save({ move: "down" }, "Order saved.")}
        >
          <ArrowDown aria-hidden="true" className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="text-destructive ml-auto"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Remove “${file.title}”? People will no longer be able to open it.`))
              run("DELETE", file.id, undefined, "File removed.");
          }}
        >
          Remove<span className="sr-only"> {file.title}</span>
        </Button>
      </div>
    </li>
  );
}

export function WorkshopFiles({ retreatId }: { retreatId: string }) {
  const endpoint = `/api/admin/retreats/${retreatId}/files`;
  const [data, setData] = useState<WorkshopFilesDto | null>(null);
  const [title, setTitle] = useState("");
  const [chosen, setChosen] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    requestJson<WorkshopFilesDto>(endpoint)
      .then((loaded) => active && setData(loaded))
      .catch((loadError) => active && setError(errorMessage(loadError)));
    return () => {
      active = false;
    };
  }, [endpoint]);

  const attempt = async (work: () => Promise<WorkshopFilesDto>, done: string) => {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      setData(await work());
      setNotice(done);
      return true;
    } catch (workError) {
      setError(errorMessage(workError));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border p-5" aria-labelledby="files-heading">
      <h2 id="files-heading" className="text-2xl">
        Files
      </h2>
      <p className="text-muted-foreground mt-2">
        Slides and handouts for people who booked. New files stay hidden until you choose when to
        share them.
      </p>
      {data?.files.length ? (
        <ul className="mt-4 divide-y rounded-lg border">
          {data.files.map((file, index) => (
            <FileRow
              key={file.id}
              file={file}
              first={index === 0}
              last={index === data.files.length - 1}
              busy={busy}
              timezone={data.timezone}
              endpoint={endpoint}
              run={(method, path, body, done) =>
                void attempt(
                  () => requestJson<WorkshopFilesDto>(`${endpoint}/${path}`, method, body),
                  done
                )
              }
            />
          ))}
        </ul>
      ) : data ? (
        <p className="mt-4 text-sm">No files yet.</p>
      ) : null}
      {data && !data.storageReady ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          File storage isn’t connected yet, so files can’t be uploaded.
        </p>
      ) : null}
      {data?.storageReady ? (
        <form
          className="bg-secondary/30 mt-4 space-y-4 rounded-lg p-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!chosen) return;
            setProgress(0);
            const added = await attempt(async () => {
              const fileId = await uploadWorkshopFile(retreatId, chosen, "file", setProgress);
              return requestJson<WorkshopFilesDto>(endpoint, "POST", {
                fileId,
                title: title.trim() || chosen.name,
              });
            }, "File added. Choose when people can open it.");
            setProgress(null);
            if (!added) return;
            setTitle("");
            setChosen(null);
            if (input.current) input.current.value = "";
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="workshop-file">Add a file</Label>
              <Input
                ref={input}
                id="workshop-file"
                type="file"
                className="bg-background mt-1 h-11"
                accept=".pdf,.ppt,.pptx,.doc,.docx,.xlsx,.png,.jpg,.jpeg,.mp3,.m4a"
                aria-describedby="workshop-file-help"
                onChange={(event) => setChosen(event.target.files?.[0] || null)}
              />
              <p id="workshop-file-help" className="text-muted-foreground mt-1 text-sm">
                PDF, PowerPoint, Word, Excel, image or audio, up to 100 MB.
              </p>
            </div>
            <div>
              <Label htmlFor="workshop-file-title">Name people will see</Label>
              <Input
                id="workshop-file-title"
                className="bg-background mt-1 h-11"
                maxLength={200}
                value={title}
                placeholder={chosen?.name}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
          </div>
          <Button type="submit" disabled={busy || !chosen}>
            {progress === null ? "Upload file" : `Uploading… ${progress}%`}
          </Button>
        </form>
      ) : null}
      <p role="status" className="mt-3 text-sm empty:hidden">
        {notice}
      </p>
      {error ? (
        <p role="alert" className="text-destructive mt-3 text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
