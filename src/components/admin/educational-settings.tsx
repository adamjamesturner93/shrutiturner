"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { AdminRetreatDetailDto } from "@/lib/api/types";
import { getCapacityLimit, type EducationalSettings } from "@/lib/retreats/educational-settings";
import { eventWallTimeToIso } from "@/lib/retreats/event-time";

type SharedSettings = Omit<EducationalSettings, "capacity">;
type SwitchKey = {
  [Key in keyof SharedSettings]: SharedSettings[Key] extends boolean ? Key : never;
}[keyof SharedSettings];

const SWITCHES: Array<{ key: SwitchKey; label: string; help: string }> = [
  {
    key: "includesExercise",
    label: "Includes exercise",
    help: "When on, attendees give their date of birth and health information, and you clear them before they join.",
  },
  {
    key: "isRecorded",
    label: "Record this workshop",
    help: "Records you, your slides and everyone’s voice, but not attendees’ cameras or names. The booking page tells people.",
  },
  {
    key: "recordingAutoStart",
    label: "Start recording automatically",
    help: "Recording starts when you start the workshop.",
  },
  {
    key: "attendeesMayUnmute",
    label: "Attendees may unmute",
    help: "Everyone joins muted. When off, only you and helpers can speak.",
  },
  {
    key: "captionsEnabled",
    label: "Live captions",
    help: "Shows what is being said as text during the workshop.",
  },
  { key: "qaEnabled", label: "Questions", help: "Attendees can send you questions privately." },
  { key: "chatEnabled", label: "Chat", help: "Attendees can message everyone." },
];

export function EducationalSettingsFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: SharedSettings;
  onChange: (value: SharedSettings) => void;
}) {
  return (
    <div className="grid gap-4">
      {SWITCHES.map(({ key, label, help }) => {
        if (key === "recordingAutoStart" && !value.isRecorded) return null;
        const id = `${idPrefix}-${key}`;
        return (
          <div key={key} className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor={id}>{label}</Label>
              <p id={`${id}-help`} className="text-muted-foreground mt-1 text-sm">
                {help}
              </p>
            </div>
            <Switch
              id={id}
              className="mt-1"
              aria-describedby={`${id}-help`}
              checked={value[key]}
              onCheckedChange={(checked) => onChange({ ...value, [key]: checked })}
            />
          </div>
        );
      })}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        {value.isRecorded ? (
          <div>
            <Label htmlFor={`${idPrefix}-replay-days`}>Replay access (days)</Label>
            <Input
              id={`${idPrefix}-replay-days`}
              className="mt-1"
              type="number"
              required
              min={1}
              max={365}
              value={value.replayAccessDurationDays || ""}
              onChange={(event) =>
                onChange({ ...value, replayAccessDurationDays: Number(event.target.value) })
              }
            />
          </div>
        ) : null}
        <div>
          <Label htmlFor={`${idPrefix}-reserved`}>Places for you and helpers</Label>
          <Input
            id={`${idPrefix}-reserved`}
            className="mt-1"
            type="number"
            required
            min={1}
            max={50}
            value={value.reservedPlaces || ""}
            onChange={(event) => onChange({ ...value, reservedPlaces: Number(event.target.value) })}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-people`}>People on each page</Label>
          <Input
            id={`${idPrefix}-people`}
            className="mt-1"
            type="number"
            min={2}
            max={49}
            aria-describedby={`${idPrefix}-people-help`}
            value={value.peoplePerPage ?? ""}
            onChange={(event) =>
              onChange({
                ...value,
                peoplePerPage: event.target.value ? Number(event.target.value) : null,
              })
            }
          />
          <p id={`${idPrefix}-people-help`} className="text-muted-foreground mt-1 text-sm">
            Leave empty to fit as many as the screen allows.
          </p>
        </div>
      </div>
    </div>
  );
}

async function readResult<T>(response: Response, fallback: string): Promise<T> {
  const payload = (await response.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string };
  } | null;
  if (!response.ok || !payload?.data) throw new Error(payload?.error?.message || fallback);
  return payload.data;
}

export function EducationalSettingsPanel({
  retreatId,
  educational,
  onSaved,
}: {
  retreatId: string;
  educational: NonNullable<AdminRetreatDetailDto["educational"]>;
  onSaved: (retreat: AdminRetreatDetailDto) => void;
}) {
  const [settings, setSettings] = useState(educational.settings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const limit = getCapacityLimit(
    { educationalFeatures: true, reservedPlaces: settings.reservedPlaces },
    educational.verifiedRoomSize
  );
  const change = (next: Partial<EducationalSettings>) => {
    setSaved(false);
    setSettings((current) => ({ ...current, ...next }));
  };

  async function save() {
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch(`/api/admin/retreats/${retreatId}/educational-settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const detail = await readResult<AdminRetreatDetailDto>(
        response,
        "Unable to save the workshop settings."
      );
      if (detail.educational) setSettings(detail.educational.settings);
      onSaved(detail);
      setSaved(true);
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Unable to save the workshop settings."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-xl border p-5" aria-labelledby="workshop-settings-heading">
      <h2 id="workshop-settings-heading" className="text-2xl">
        Workshop settings
      </h2>
      <form
        className="mt-4 space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={saving} className="space-y-5">
          <legend className="sr-only">Workshop settings</legend>
          <div>
            <Label htmlFor="workshop-capacity">Tickets for sale</Label>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <Input
                id="workshop-capacity"
                type="number"
                required
                min={1}
                max={limit}
                className="max-w-32"
                aria-describedby="workshop-capacity-help"
                value={settings.capacity || ""}
                onChange={(event) => change({ capacity: Number(event.target.value) })}
              />
              <Button type="button" variant="outline" onClick={() => change({ capacity: limit })}>
                Fill the room ({limit})
              </Button>
            </div>
            <p id="workshop-capacity-help" className="text-muted-foreground mt-1 text-sm">
              The live room holds {educational.verifiedRoomSize} people, including the places kept
              for you and helpers.
            </p>
          </div>
          <EducationalSettingsFields idPrefix="workshop" value={settings} onChange={change} />
        </fieldset>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save settings"}
          </Button>
          <p role="status" className="text-sm">
            {saved ? "Settings saved." : ""}
          </p>
        </div>
      </form>
    </section>
  );
}

export function DuplicateWorkshop({
  retreat,
}: {
  retreat: Pick<AdminRetreatDetailDto, "id" | "timezone">;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [startsAt, setStartsAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Kept while retrying the same date, so a lost reply cannot create two drafts.
  const request = useRef({ startsAt: "", key: "" });

  async function duplicate() {
    setBusy(true);
    setError("");
    try {
      const start = eventWallTimeToIso(startsAt, retreat.timezone);
      if (request.current.startsAt !== start)
        request.current = { startsAt: start, key: crypto.randomUUID() };
      const response = await fetch(`/api/admin/retreats/${retreat.id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestKey: request.current.key, startsAt: start }),
      });
      const created = await readResult<{ id: string }>(
        response,
        "Unable to duplicate this workshop."
      );
      router.push(`/admin/retreats/${created.id}?section=setup`);
    } catch (duplicateError) {
      setError(
        duplicateError instanceof Error
          ? duplicateError.message
          : "Unable to duplicate this workshop."
      );
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        setOpen(value);
        setError("");
        if (value) request.current = { startsAt: "", key: "" };
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Copy aria-hidden="true" />
          Duplicate workshop
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Duplicate as a draft</DialogTitle>
          <DialogDescription>
            Copies the settings, prices and hosts to a new private date on the same event page.
            Bookings, chat and recordings are not copied. Early-bird prices need setting again.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void duplicate();
          }}
        >
          <div>
            <Label htmlFor="duplicate-start">New start time ({retreat.timezone})</Label>
            <Input
              id="duplicate-start"
              type="datetime-local"
              required
              disabled={busy}
              value={startsAt}
              onChange={(event) => setStartsAt(event.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create draft"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
