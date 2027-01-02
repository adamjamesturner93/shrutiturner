"use client";

import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { AdminLayout } from "@/components/admin-layout";
import { AppPageHeader } from "@/components/app-surface";
import { InlineLoadingStatus } from "@/components/loading-region";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage, isApiSuccess } from "@/lib/api/client";
import { describeRecord } from "@/lib/privacy/describe-record";
import { RECORD_PURPOSES } from "@/lib/privacy/record-purposes";

type Person = { id: string; name: string; email: string; hasAccount: boolean };
type Hold = {
  id: string;
  name: string | null;
  email: string;
  hasAccount: boolean;
  reason: string;
  tellPerson: boolean;
  reviewOn: string;
  createdAt: string;
  liftedAt: string | null;
  liftReason: string | null;
};
type Overview = { holds: Hold[]; uncertain: Array<Person & { couldBe: Person[] }> };
type OpenedRecord = Person & {
  phone: string | null;
  dob: string | null;
  joined: Person[];
  records: Array<{
    id: string;
    type: string;
    occurredAt: string;
    endsAt: string | null;
    /** The activity this was copied for. */
    partOf: string | null;
    data: unknown;
  }>;
};

const API = "/api/admin/private-records";

class RequestError extends Error {
  constructor(
    message: string,
    readonly details: unknown
  ) {
    super(message);
  }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    cache: "no-store",
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !isApiSuccess<T>(payload))
    throw new RequestError(
      getApiErrorMessage(payload, "Something went wrong. Please try again."),
      (payload as { error?: { details?: unknown } } | null)?.error?.details
    );
  return payload.data;
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Please try again.";
const day = (value: string) =>
  new Date(value).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });
const text = (form: FormData, name: string) => String(form.get(name) || "").trim();

/** Runs one action at a time, and keeps its error beside the button that caused it. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Problem({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-destructive text-sm">
      {children}
    </p>
  ) : null;
}

function PersonLine({ person }: { person: Person }) {
  return (
    <div>
      <p className="font-medium">{person.name}</p>
      <p className="text-muted-foreground text-sm break-all">
        {person.email} · {person.hasAccount ? "has an account" : "no account"}
      </p>
    </div>
  );
}

function OpenForm({ person, onOpen }: { person: Person; onOpen: (record: OpenedRecord) => void }) {
  const id = useId();
  const { busy, error, run } = useAction();
  return (
    <form
      className="bg-muted/40 space-y-4 rounded-lg p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void run(async () =>
          onOpen(
            await request<OpenedRecord>(`/people/${person.id}/open`, {
              purpose: form.get("purpose") || undefined,
              note: text(form, "note"),
            })
          )
        );
      }}
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Why are you opening this record?</legend>
        {Object.entries(RECORD_PURPOSES).map(([value, label]) => (
          <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
            <input type="radio" name="purpose" value={value} required className="size-4" />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="space-y-2">
        <Label htmlFor={`${id}-note`}>What is it about?</Label>
        <Input
          id={`${id}-note`}
          name="note"
          required
          minLength={5}
          maxLength={300}
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          This goes in the audit log, which other admins can read. Leave out names and health
          details.
        </p>
      </div>
      <Problem>{error}</Problem>
      <Button type="submit" disabled={busy}>
        {busy ? "Opening…" : "Open record"}
      </Button>
    </form>
  );
}

function SearchResult({
  person,
  onOpen,
}: {
  person: Person;
  onOpen: (record: OpenedRecord) => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PersonLine person={person} />
        <Button
          type="button"
          variant="outline"
          aria-expanded={asking}
          aria-label={asking ? `Cancel opening ${person.name}` : `Open ${person.name}'s record`}
          onClick={() => setAsking((value) => !value)}
        >
          {asking ? "Cancel" : "Open"}
        </Button>
      </div>
      {asking ? <OpenForm person={person} onOpen={onOpen} /> : null}
    </li>
  );
}

function Search({ onOpen }: { onOpen: (record: OpenedRecord) => void }) {
  const { busy, error, run } = useAction();
  const [result, setResult] = useState<{ people: Person[]; more: boolean } | null>(null);
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl">Find someone&apos;s record</h2>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-sm">
          These are copies of what&apos;s needed if someone says they were injured: what they took
          part in, what they told you about their health, and what they agreed to. Open one only for
          a claim, a complaint or a request from the person. Each opening is logged.
        </p>
        <form
          role="search"
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            const query = text(new FormData(event.currentTarget), "query");
            void run(async () => setResult(await request("/search", { query })));
          }}
        >
          <Label htmlFor="record-search">Name or email address</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="record-search"
              name="query"
              required
              minLength={2}
              className="min-w-0 flex-1 basis-56"
            />
            <Button type="submit" disabled={busy}>
              {busy ? "Searching…" : "Search"}
            </Button>
          </div>
        </form>
        <Problem>{error}</Problem>
        <div role="status" className="text-sm">
          {!result || busy
            ? null
            : result.people.length
              ? `${result.people.length} found${result.more ? ". There are more, so type more of the name." : ""}`
              : "No records found. Only people who have taken part in something physical have one."}
        </div>
        {result?.people.length ? (
          <ul className="space-y-3">
            {result.people.map((person) => (
              <SearchResult key={person.id} person={person} onOpen={onOpen} />
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** With a person, the hold is for them. Without one, it asks for an email address. */
function HoldForm({
  person,
  onDone,
  onCancel,
}: {
  person?: Person;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const { busy, error, run } = useAction();
  const [unknownEmail, setUnknownEmail] = useState(false);
  const [tellPerson, setTellPerson] = useState(true);
  return (
    <form
      className="space-y-4 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void run(async () => {
          try {
            await request("/holds", {
              ...(person
                ? { personId: person.id }
                : { email: text(form, "email"), name: text(form, "name") }),
              reason: text(form, "reason"),
              reviewOn: text(form, "reviewOn"),
              tellPerson,
              confirmUnknown: form.get("confirmUnknown") === "on",
            });
          } catch (failure) {
            if ((failure as RequestError).details) setUnknownEmail(true);
            throw failure;
          }
          onDone("Hold added. Nothing about them will be deleted until you lift it.");
        });
      }}
    >
      <h3 className="text-lg">{person ? `Hold for ${person.name}` : "Add a hold"}</h3>
      {person ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={`${id}-email`}>Email address</Label>
            <Input
              id={`${id}-email`}
              name="email"
              type="email"
              required
              onChange={() => setUnknownEmail(false)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-name`}>Name (optional)</Label>
            <Input id={`${id}-name`} name="name" maxLength={200} />
          </div>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor={`${id}-reason`}>Why is it needed?</Label>
        <Textarea
          id={`${id}-reason`}
          name="reason"
          required
          minLength={5}
          maxLength={1000}
          aria-describedby={`${id}-reason-hint`}
        />
        <p id={`${id}-reason-hint`} className="text-muted-foreground text-sm">
          Only you can see this.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-review`}>Look at it again on</Label>
        <Input
          id={`${id}-review`}
          name="reviewOn"
          type="date"
          required
          className="w-fit"
          aria-describedby={`${id}-review-hint`}
        />
        <p id={`${id}-review-hint`} className="text-muted-foreground text-sm">
          Within the next 12 months. The hold stays until you lift it, even after this date.
        </p>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox
          id={`${id}-tell`}
          checked={tellPerson}
          onCheckedChange={(value) => setTellPerson(value === true)}
          aria-describedby={`${id}-tell-hint`}
          className="mt-0.5"
        />
        <div className="space-y-1">
          <Label htmlFor={`${id}-tell`}>Tell them if they ask to delete their account</Label>
          <p id={`${id}-tell-hint`} className="text-muted-foreground text-sm">
            They&apos;ll see that the request is paused for a legal reason. Untick this only if
            there&apos;s a legal reason not to tell them.
          </p>
        </div>
      </div>
      <Problem>{error}</Problem>
      {unknownEmail ? (
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input type="checkbox" name="confirmUnknown" className="size-4" />
          The address is right. Add the hold anyway.
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Adding…" : "Add hold"}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Opened({
  record,
  onClose,
  onChanged,
}: {
  record: OpenedRecord;
  onClose: () => void;
  onChanged: (message: string) => void;
}) {
  const [holding, setHolding] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { busy, error, run } = useAction();
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <h2 tabIndex={-1} ref={heading} className="text-xl outline-none">
          {record.name}
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setHolding(true)}>
            Add a legal hold
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Close record
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {holding ? (
          <HoldForm
            person={record}
            onCancel={() => setHolding(false)}
            onDone={(message) => {
              setHolding(false);
              onChanged(message);
            }}
          />
        ) : null}
        <Details
          rows={[
            { label: "Email", value: record.email },
            { label: "Phone", value: record.phone || "Not given" },
            { label: "Date of birth", value: record.dob ? day(record.dob) : "Not given" },
            { label: "Account", value: record.hasAccount ? "Yes" : "No" },
          ]}
        />
        {record.joined.length ? (
          <section className="space-y-3">
            <h3 className="text-lg">Also recorded as</h3>
            <ul className="space-y-3">
              {record.joined.map((person) => (
                <li
                  key={person.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
                >
                  <PersonLine person={person} />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    aria-label={`${person.name} is someone else`}
                    onClick={() =>
                      void run(async () => {
                        await request(`/people/${person.id}/decision`, {});
                        onClose();
                        onChanged(`${person.name} is now kept as a separate person.`);
                      })
                    }
                  >
                    This is someone else
                  </Button>
                </li>
              ))}
            </ul>
            <Problem>{error}</Problem>
          </section>
        ) : null}
        <section className="space-y-3">
          <h3 className="text-lg">Records, newest first</h3>
          {record.records.length ? null : <p>Nothing is recorded for this person yet.</p>}
          <ol className="space-y-3">
            {record.records.map((entry) => {
              const { title, when, rows } = describeRecord(entry);
              return (
                <li
                  key={entry.id}
                  className={`space-y-3 rounded-lg border p-4 ${entry.partOf ? "ml-4 sm:ml-8" : ""}`}
                >
                  <div>
                    <h4 className="font-medium">{title}</h4>
                    <p className="text-muted-foreground text-sm">{when}</p>
                  </div>
                  <Details rows={rows} />
                </li>
              );
            })}
          </ol>
        </section>
      </CardContent>
    </Card>
  );
}

function Details({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[minmax(0,14rem)_1fr]">
      {rows.map(({ label, value }, index) => (
        <div key={index} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mb-2 min-w-0 break-words whitespace-pre-line sm:mb-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Uncertain({
  people,
  onChanged,
}: {
  people: Overview["uncertain"];
  onChanged: (message: string) => void;
}) {
  const { busy, error, run } = useAction();
  const decide = (id: string, message: string, sameAsId?: string) =>
    void run(async () => {
      await request(`/people/${id}/decision`, sameAsId ? { sameAsId } : {});
      onChanged(message);
    });
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl">Same person, or someone else?</h2>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-sm">
          These people share an email address with someone else, as couples and families often do.
          Records are joined only if you say they&apos;re the same person.
        </p>
        <Problem>{error}</Problem>
        <ul className="space-y-3">
          {people.map((person) => (
            <li key={person.id} className="space-y-3 rounded-lg border p-4">
              <PersonLine person={person} />
              <div className="flex flex-wrap gap-2">
                {person.couldBe.map((other) => (
                  <Button
                    key={other.id}
                    type="button"
                    variant="outline"
                    className="h-auto min-h-9 whitespace-normal"
                    disabled={busy}
                    onClick={() =>
                      decide(
                        person.id,
                        `${person.name} and ${other.name} are now shown together.`,
                        other.id
                      )
                    }
                  >
                    Same person as {other.name} ({other.hasAccount ? "account" : "guest"})
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  aria-label={`${person.name} is someone else`}
                  onClick={() => decide(person.id, `${person.name} is kept as a separate person.`)}
                >
                  Someone else
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function ActiveHold({ hold, onChanged }: { hold: Hold; onChanged: (message: string) => void }) {
  const id = useId();
  const [form, setForm] = useState<"review" | "lift" | null>(null);
  const { busy, error, run } = useAction();
  const who = hold.name || hold.email;
  const due = new Date(hold.reviewOn).getTime() <= Date.now();
  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="text-lg">{who}</h3>
          <p className="text-muted-foreground text-sm break-all">
            {hold.email} · {hold.hasAccount ? "has an account" : "no account"}
          </p>
        </div>
        <p className={due ? "text-destructive text-sm font-medium" : "text-sm"}>
          {due ? "Review due since" : "Review on"} {day(hold.reviewOn)}
        </p>
      </div>
      <p className="text-sm whitespace-pre-line">{hold.reason}</p>
      <p className="text-muted-foreground text-sm">
        Added {day(hold.createdAt)}.{" "}
        {hold.tellPerson
          ? "They'll be told if they ask to delete their account."
          : "They won't be told about the hold."}
      </p>
      {form ? (
        <form
          className="bg-muted/40 space-y-4 rounded-lg p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void run(async () => {
              await request(
                `/holds/${hold.id}`,
                form === "review"
                  ? { action: "review", reviewOn: text(data, "reviewOn") }
                  : { action: "lift", reason: text(data, "reason") }
              );
              onChanged(
                form === "review"
                  ? `The hold for ${who} stays. The new review date is saved.`
                  : `The hold for ${who} is lifted.`
              );
            });
          }}
        >
          {form === "review" ? (
            <div className="space-y-2">
              <Label htmlFor={`${id}-date`}>Keep the hold, and look at it again on</Label>
              <Input id={`${id}-date`} name="reviewOn" type="date" required className="w-fit" />
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor={`${id}-reason`}>Why is it no longer needed?</Label>
              <Textarea
                id={`${id}-reason`}
                name="reason"
                required
                minLength={5}
                maxLength={1000}
                aria-describedby={`${id}-lift-hint`}
              />
              <p id={`${id}-lift-hint`} className="text-muted-foreground text-sm">
                The normal rules for keeping and deleting their information start again.
              </p>
            </div>
          )}
          <Problem>{error}</Problem>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : form === "review" ? "Keep the hold" : "Lift the hold"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            aria-label={`Review the hold for ${who}`}
            onClick={() => setForm("review")}
          >
            Review
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label={`Lift the hold for ${who}`}
            onClick={() => setForm("lift")}
          >
            Lift
          </Button>
        </div>
      )}
    </li>
  );
}

function Holds({ holds, onChanged }: { holds: Hold[]; onChanged: (message: string) => void }) {
  const [adding, setAdding] = useState(false);
  const active = holds.filter((hold) => !hold.liftedAt);
  const lifted = holds.filter((hold) => hold.liftedAt);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl">Legal holds</h2>
        {adding ? null : (
          <Button type="button" variant="outline" onClick={() => setAdding(true)}>
            Add a hold
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-sm">
          A hold stops anything about someone being deleted, for example while there&apos;s a claim
          or complaint. It works for people with and without an account.
        </p>
        {adding ? (
          <HoldForm
            onCancel={() => setAdding(false)}
            onDone={(message) => {
              setAdding(false);
              onChanged(message);
            }}
          />
        ) : null}
        {active.length ? (
          <ul className="space-y-3">
            {active.map((hold) => (
              // A new review date closes the form.
              <ActiveHold key={`${hold.id}-${hold.reviewOn}`} hold={hold} onChanged={onChanged} />
            ))}
          </ul>
        ) : (
          <p className="text-sm">Nobody is on hold.</p>
        )}
        {lifted.length ? (
          <details>
            <summary className="min-h-8 cursor-pointer text-sm font-medium">
              Lifted holds ({lifted.length})
            </summary>
            <ul className="mt-3 space-y-3">
              {lifted.map((hold) => (
                <li key={hold.id} className="rounded-lg border p-4 text-sm">
                  <p className="font-medium">{hold.name || hold.email}</p>
                  <p>
                    Lifted {day(hold.liftedAt as string)}: {hold.liftReason}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function AdminPrivateRecords() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [opened, setOpened] = useState<OpenedRecord | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setOverview(await request<Overview>(""));
    } catch (failure) {
      setError(messageOf(failure));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const changed = (text: string) => {
    toast.success(text);
    void load();
  };

  return (
    <AdminLayout title="Private records - Shruti Turner">
      <div className="space-y-6">
        <AppPageHeader
          eyebrow="Only Shruti"
          title="Private records"
          description="Records kept in case of a claim, and legal holds. Other admins can't open this page."
        />
        {error ? (
          <div role="alert" className="space-y-3">
            <p>{error}</p>
            <Button type="button" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : null}
        {!overview && !error ? <InlineLoadingStatus label="Loading…" /> : null}
        {overview ? (
          <>
            {opened ? (
              <Opened record={opened} onClose={() => setOpened(null)} onChanged={changed} />
            ) : (
              <Search onOpen={setOpened} />
            )}
            {overview.uncertain.length ? (
              <Uncertain people={overview.uncertain} onChanged={changed} />
            ) : null}
            <Holds holds={overview.holds} onChanged={changed} />
          </>
        ) : null}
      </div>
    </AdminLayout>
  );
}
