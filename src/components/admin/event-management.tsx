"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AdminRetreatDetailDto } from "@/lib/api/types";
import type { EventManagementDto, ReschedulePreviewDto } from "@/lib/retreats/event-management";
import { eventIsoToWallTime, eventWallTimeToIso } from "@/lib/retreats/event-time";

const panel = "rounded-xl border p-5";
const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

async function send<T>(url: string, method: "POST" | "PUT", body: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message || "Something went wrong. Try again.");
  return payload;
}
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";

type SectionProps = {
  retreat: AdminRetreatDetailDto;
  management: EventManagementDto;
  onChanged: (notice: string) => Promise<void>;
};

export function EventManagement({
  retreat,
  reload,
}: {
  retreat: AdminRetreatDetailDto;
  reload: () => Promise<void>;
}) {
  const [management, setManagement] = useState<EventManagementDto | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    const response = await fetch(`/api/admin/retreats/${retreat.id}/manage`, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load this page. Reload it to try again.");
    setManagement(await response.json());
  }, [retreat.id]);
  useEffect(() => {
    void load().catch((loadError) => setError(messageOf(loadError)));
  }, [load]);
  // Shows when a message sent just now has reached everyone. Later ones finish with the daily job.
  const sending = management?.messages.some(
    (message) => !message.completedAt && Date.now() - Date.parse(message.createdAt) < 180_000
  );
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(() => void load().catch(() => {}), 4000);
    return () => clearInterval(timer);
  }, [sending, load]);
  const onChanged = async (message: string) => {
    // Refresh first: the forms start again from the saved details, which would clear new typing.
    await Promise.all([load(), reload()]).catch((loadError) => setError(messageOf(loadError)));
    setNotice(message);
  };
  // A message changes nothing in the forms, so say it is on its way without waiting for a refresh.
  const onSent = (message: string) => {
    setNotice(message);
    void load().catch((loadError) => setError(messageOf(loadError)));
  };

  if (!management)
    return error ? <p role="alert">{error}</p> : <p role="status">Loading changes and messages…</p>;
  const finished = management.hasStarted || ["cancelled", "completed"].includes(retreat.status);
  // Start each form again from what was saved.
  const version = [
    retreat.startDate,
    retreat.endDate,
    retreat.capacity,
    management.bookingClosesAt,
    ...retreat.ratePlans.map((rate) => rate.totalPricePence),
  ].join();
  return (
    <div className="space-y-6">
      <div role="status">
        {notice ? (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            {notice}
          </p>
        ) : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {!["draft", "cancelled"].includes(retreat.status) ? (
        <MessageSection retreat={retreat} management={management} onSent={onSent} />
      ) : null}
      {finished ? (
        <p className="text-muted-foreground">
          This event has started or finished, so its date, places and prices can’t be changed.
        </p>
      ) : (
        <>
          <RescheduleSection
            key={`dates-${version}`}
            retreat={retreat}
            management={management}
            onChanged={onChanged}
          />
          {retreat.status !== "draft" ? (
            <SalesSection
              key={`sales-${version}`}
              retreat={retreat}
              management={management}
              onChanged={onChanged}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

function MessageSection({
  retreat,
  management,
  onSent,
}: Omit<SectionProps, "onChanged"> & { onSent: (notice: string) => void }) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { recipientCount, messages } = management;
  async function submit() {
    setBusy(true);
    setError("");
    try {
      await send(`/api/admin/retreats/${retreat.id}/messages`, "POST", { subject, body });
      setConfirming(false);
      setSubject("");
      setBody("");
      onSent(`Your message is being sent to ${people(recipientCount)}.`);
    } catch (submitError) {
      setError(messageOf(submitError));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={panel} aria-labelledby="message-heading">
      <h2 id="message-heading" className="text-xl">
        Message everyone
      </h2>
      <p className="text-muted-foreground mt-1 text-sm">
        {recipientCount
          ? `Emails ${people(recipientCount)} separately, so nobody sees anyone else’s address. Replies come to you.`
          : "Nobody has booked yet."}
      </p>
      {recipientCount ? (
        <form
          className="mt-4 max-w-2xl space-y-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            setError("");
            setConfirming(true);
          }}
        >
          <div>
            <Label htmlFor="message-subject">Subject</Label>
            <Input
              id="message-subject"
              className="mt-1"
              required
              maxLength={150}
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="message-body">Message</Label>
            <Textarea
              id="message-body"
              className="mt-1 min-h-40"
              required
              maxLength={5000}
              aria-describedby="message-help"
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
            <p id="message-help" className="text-muted-foreground mt-1 text-sm">
              It starts with “Hi” and their first name, and ends with your name and a link to their
              booking. Leave an empty line between paragraphs.
            </p>
          </div>
          <Button type="submit" disabled={!subject.trim() || !body.trim()}>
            Review and send
          </Button>
        </form>
      ) : null}
      {messages.length ? (
        <div className="mt-6">
          <h3 className="font-medium">Sent messages</h3>
          <ul className="mt-2 divide-y">
            {messages.map((message) => (
              <li key={message.id} className="py-3">
                <details>
                  <summary className="cursor-pointer">
                    {message.subject}
                    <span className="text-muted-foreground block text-sm">
                      {new Intl.DateTimeFormat("en-GB", {
                        dateStyle: "medium",
                        timeStyle: "short",
                        timeZone: "Europe/London",
                      }).format(new Date(message.createdAt))}
                      {message.completedAt
                        ? ` · sent to ${people(message.sentCount)}`
                        : " · still sending"}
                    </span>
                  </summary>
                  <p className="mt-2 text-sm whitespace-pre-line">{message.body}</p>
                </details>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Dialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send to {people(recipientCount)}?</DialogTitle>
            <DialogDescription>Emails can’t be taken back once they’re sent.</DialogDescription>
          </DialogHeader>
          <div className="max-h-72 overflow-y-auto rounded-lg border p-4 text-sm">
            <p className="font-medium">{subject}</p>
            <p className="mt-3 whitespace-pre-line">{body}</p>
          </div>
          {error ? <p role="alert">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              Keep editing
            </Button>
            <Button disabled={busy} onClick={() => void submit()}>
              {busy ? "Sending…" : "Send message"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RescheduleSection({ retreat, onChanged }: SectionProps) {
  const [starts, setStarts] = useState(eventIsoToWallTime(retreat.startDate, retreat.timezone));
  const [ends, setEnds] = useState(eventIsoToWallTime(retreat.endDate, retreat.timezone));
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<ReschedulePreviewDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(previewOnly: boolean) {
    setBusy(true);
    setError("");
    try {
      const result = await send<ReschedulePreviewDto>(
        `/api/admin/retreats/${retreat.id}/reschedule`,
        "POST",
        {
          preview: previewOnly,
          startsAt: eventWallTimeToIso(starts, retreat.timezone),
          endsAt: eventWallTimeToIso(ends, retreat.timezone),
          expectedStartsAt: retreat.startDate,
          note,
        }
      );
      if (previewOnly) return setPreview(result);
      setPreview(null);
      await onChanged(
        `Moved to ${result.to}.${result.recipientCount ? ` ${people(result.recipientCount)} will be emailed.` : ""} If the event page mentions the old date or time, update its text too.`
      );
    } catch (submitError) {
      setError(messageOf(submitError));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={panel} aria-labelledby="dates-heading">
      <h2 id="dates-heading" className="text-xl">
        Date and time
      </h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Times are in {retreat.timezone.replaceAll("_", " ")}. You’ll see who is told before anything
        changes.
      </p>
      <form
        className="mt-4 max-w-2xl space-y-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void submit(true);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="new-start">Starts</Label>
            <Input
              id="new-start"
              className="mt-1"
              type="datetime-local"
              required
              value={starts}
              onChange={(event) => setStarts(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="new-end">Ends</Label>
            <Input
              id="new-end"
              className="mt-1"
              type="datetime-local"
              required
              value={ends}
              onChange={(event) => setEnds(event.target.value)}
            />
          </div>
        </div>
        {retreat.status !== "draft" ? (
          <div>
            <Label htmlFor="reschedule-note">Add a note to the email (optional)</Label>
            <Textarea
              id="reschedule-note"
              className="mt-1"
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        ) : null}
        {error && !preview ? <p role="alert">{error}</p> : null}
        <Button type="submit" disabled={busy}>
          {busy && !preview ? "Checking…" : "Review the change"}
        </Button>
      </form>
      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && !busy && setPreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move this event?</DialogTitle>
            <DialogDescription>
              {preview?.recipientCount
                ? `${people(preview.recipientCount)} will be emailed the new time and asked to reply if it doesn’t work for them.`
                : "Nobody needs to be told."}
            </DialogDescription>
          </DialogHeader>
          {preview ? (
            <div className="space-y-3 text-sm">
              <dl className="space-y-2">
                <div>
                  <dt className="text-muted-foreground">From</dt>
                  <dd>{preview.from}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">To</dt>
                  <dd className="font-medium">{preview.to}</dd>
                </div>
              </dl>
              <ul className="list-disc space-y-1 pl-5">
                {preview.recipientCount && retreat.paymentPolicy === "deposit" ? (
                  <li>Anyone with a balance to pay keeps the due date they agreed to.</li>
                ) : null}
                {preview.balancesDueAfterStart ? (
                  <li>
                    {preview.balancesDueAfterStart}{" "}
                    {preview.balancesDueAfterStart === 1 ? "balance is" : "balances are"} due after
                    the new start. Please contact them about paying sooner.
                  </li>
                ) : null}
                {preview.closingTimeRemoved ? (
                  <li>Bookings will close when the event starts, not at the time you set.</li>
                ) : null}
                {preview.earlyBirdRemoved ? (
                  <li>The early-bird offer will end, because it runs past the new start.</li>
                ) : null}
              </ul>
            </div>
          ) : null}
          {error ? <p role="alert">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>
              Go back
            </Button>
            <Button disabled={busy} onClick={() => void submit(false)}>
              {busy
                ? "Moving…"
                : preview?.recipientCount
                  ? "Move and email everyone"
                  : "Move event"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function SalesSection({ retreat, management, onChanged }: SectionProps) {
  const rates = retreat.ratePlans.filter((rate) => rate.active);
  const [places, setPlaces] = useState(String(retreat.capacity));
  const [prices, setPrices] = useState<Record<string, string>>(
    Object.fromEntries(rates.map((rate) => [rate.id, (rate.totalPricePence / 100).toFixed(2)]))
  );
  const [closes, setCloses] = useState(
    management.bookingClosesAt
      ? eventIsoToWallTime(management.bookingClosesAt, retreat.timezone)
      : ""
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const changedPrices = rates
        .map((rate) => ({
          id: rate.id,
          pricePence: Math.round(Number(prices[rate.id]) * 100),
          old: rate.totalPricePence,
        }))
        .filter((rate) => rate.pricePence !== rate.old)
        .map(({ id, pricePence }) => ({ id, pricePence }));
      await send(`/api/admin/retreats/${retreat.id}/manage`, "PUT", {
        ...(management.canEditPlaces ? { capacity: Number(places) } : {}),
        ...(changedPrices.length ? { prices: changedPrices } : {}),
        bookingClosesAt: closes ? eventWallTimeToIso(closes, retreat.timezone) : null,
      });
      await onChanged(
        `Saved.${changedPrices.length ? " If the event page mentions the old price, update its text too." : ""}`
      );
    } catch (submitError) {
      setError(messageOf(submitError));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={panel} aria-labelledby="sales-heading">
      <h2 id="sales-heading" className="text-xl">
        Places, prices and closing time
      </h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Changes apply to new bookings. Everyone who has booked keeps the price they agreed to.
      </p>
      <form className="mt-4 max-w-2xl space-y-4" onSubmit={(event) => void submit(event)}>
        {management.canEditPlaces ? (
          <div>
            <Label htmlFor="places">Places</Label>
            <Input
              id="places"
              className="mt-1 max-w-40"
              type="number"
              required
              min={Math.max(management.bookedPlaces, 1)}
              max={management.placesLimit}
              aria-describedby="places-help"
              value={places}
              onChange={(event) => setPlaces(event.target.value)}
            />
            <p id="places-help" className="text-muted-foreground mt-1 text-sm">
              {management.bookedPlaces} booked or being paid for.
            </p>
          </div>
        ) : null}
        {rates.map((rate) => (
          <div key={rate.id}>
            <Label htmlFor={`price-${rate.id}`}>
              {rate.roomLabel}, {rate.guestCount === 1 ? "one guest" : `${rate.guestCount} guests`}:
              total price (£)
            </Label>
            <Input
              id={`price-${rate.id}`}
              className="mt-1 max-w-40"
              type="number"
              required
              min="0"
              step="0.01"
              value={prices[rate.id]}
              onChange={(event) => setPrices({ ...prices, [rate.id]: event.target.value })}
            />
          </div>
        ))}
        <div>
          <Label htmlFor="closes">Close bookings early (optional)</Label>
          <Input
            id="closes"
            className="mt-1 max-w-64"
            type="datetime-local"
            aria-describedby="closes-help"
            value={closes}
            onChange={(event) => setCloses(event.target.value)}
          />
          <p id="closes-help" className="text-muted-foreground mt-1 text-sm">
            Leave empty to keep selling until the event starts.
          </p>
        </div>
        {error ? <p role="alert">{error}</p> : null}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save changes"}
        </Button>
      </form>
    </section>
  );
}
