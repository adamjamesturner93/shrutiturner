"use client";

import { useEffect, useState } from "react";
import { WorkshopFiles } from "@/components/admin/workshop-files";
import { WorkshopReplay } from "@/components/admin/workshop-replay";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { HostQuestionList } from "@/components/workshop-questions";
import { useWorkshopQuestions } from "@/hooks/use-workshop-questions";
import type { WorkshopHelperDto } from "@/lib/retreats/workshop-helpers";

function WorkshopHelpers({ retreatId }: { retreatId: string }) {
  const [helpers, setHelpers] = useState<WorkshopHelperDto[] | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const endpoint = `/api/admin/retreats/${retreatId}/helpers`;

  const send = async (method: "GET" | "POST" | "DELETE", body?: object) => {
    const response = await fetch(endpoint, {
      method,
      cache: "no-store",
      ...(body
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
    const payload = (await response.json().catch(() => null)) as {
      data?: WorkshopHelperDto[];
      error?: { message?: string };
    } | null;
    if (!response.ok || !payload?.data)
      throw new Error(payload?.error?.message || "Something went wrong. Please try again.");
    return payload.data;
  };
  useEffect(() => {
    let active = true;
    send("GET")
      .then((data) => active && setHelpers(data))
      .catch((loadError: Error) => active && setError(loadError.message));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  const change = async (method: "POST" | "DELETE", body: object, done: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setHelpers(await send(method, body));
      setNotice(done);
      return true;
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "Something went wrong.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border p-5" aria-labelledby="helpers-heading">
      <h2 id="helpers-heading" className="text-2xl">
        Helpers
      </h2>
      <p className="text-muted-foreground mt-2">
        Helpers join this workshop with the same controls as you, including muting people, removing
        them, answering questions and ending the workshop. They can’t see the admin area.
      </p>
      {helpers?.length ? (
        <ul className="mt-4 divide-y rounded-lg border">
          {helpers.map((helper) => (
            <li
              key={helper.userId}
              className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium break-words">{helper.name}</p>
                <p className="text-muted-foreground break-all">{helper.email}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`Remove ${helper.name} as a helper`}
                onClick={() =>
                  void change("DELETE", { userId: helper.userId }, `${helper.name} was removed.`)
                }
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : helpers ? (
        <p className="mt-4 text-sm">No helpers yet.</p>
      ) : null}
      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            await change(
              "POST",
              { email },
              "Helper added. Copy the link and send it to them; no email is sent."
            )
          )
            setEmail("");
        }}
      >
        <div className="min-w-0 flex-1 basis-64">
          <Label htmlFor="helper-email">Helper’s email address</Label>
          <Input
            id="helper-email"
            className="mt-1"
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-describedby="helper-email-help"
          />
        </div>
        <Button type="submit" disabled={busy}>
          Add helper
        </Button>
      </form>
      <p id="helper-email-help" className="text-muted-foreground mt-2 text-sm">
        They need an account on this site first.
      </p>
      {helpers?.length ? (
        <div className="mt-4">
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              const link = `${window.location.origin}/dashboard/retreats/host/${retreatId}`;
              setError("");
              try {
                await navigator.clipboard.writeText(link);
                setNotice("Link copied.");
              } catch {
                setNotice(`Copy this link: ${link}`);
              }
            }}
          >
            Copy the helpers’ link
          </Button>
        </div>
      ) : null}
      <p role="status" className="mt-3 text-sm break-words empty:hidden">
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

function WorkshopQuestionsAdmin({ retreatId }: { retreatId: string }) {
  const { questions, error, change } = useWorkshopQuestions(
    `/api/retreats/live/${retreatId}/questions`
  );
  return (
    <section className="rounded-xl border p-5" aria-labelledby="questions-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="questions-heading" className="text-2xl">
          Questions
        </h2>
        {questions?.length ? (
          <Button asChild variant="outline">
            <a href={`/api/admin/retreats/${retreatId}/questions/export`} download>
              Download as a spreadsheet
            </a>
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground mt-2 mb-4">
        Answer anything you didn’t reach. Answers appear on the workshop’s live page, even after it
        ends; no email is sent.
      </p>
      {questions?.length === 0 ? (
        <p className="text-sm">No questions yet.</p>
      ) : (
        <HostQuestionList questions={questions} error={error} onChange={change} />
      )}
    </section>
  );
}

/** The replay, files, helpers and questions for one educational workshop. */
export function WorkshopTeaching({ retreatId }: { retreatId: string }) {
  return (
    <div className="space-y-6">
      <WorkshopReplay retreatId={retreatId} />
      <WorkshopFiles retreatId={retreatId} />
      <WorkshopHelpers retreatId={retreatId} />
      <WorkshopQuestionsAdmin retreatId={retreatId} />
    </div>
  );
}
