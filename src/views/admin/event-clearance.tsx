"use client";
import Link from "next/link";
import { useState } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { Button } from "@/components/ui/button";
import { hubRequest, useHubData, panelClass } from "@/components/hub/use-hub-data";
import type { getEventClearanceReviews } from "@/lib/retreats/offering-clearance";
import { adminClearanceLabels, awaitingClearance } from "@/lib/retreats/clearance-policy";

type Review = Awaited<ReturnType<typeof getEventClearanceReviews>>[number];
type Outcome = { id: string; cleared: boolean; reason?: string };
/** The most people one request can clear. */
const BATCH = 100;

const name = (review: Review) =>
  `${review.user.firstName || ""} ${review.user.lastName || ""}`.trim() || "Unnamed attendee";
/** Health information changed after a confirmation has to be confirmed again by the attendee. */
const isCurrent = (review: Review) =>
  Boolean(
    review.confirmedAt &&
    review.user.healthProfile &&
    !review.user.healthProfile.reviewRequestedAt &&
    new Date(review.user.healthProfile.lastUpdatedAt).toISOString() === review.healthRevision
  );
const nothingDeclared = (review: Review) =>
  isCurrent(review) &&
  review.status === "ready" &&
  review.user.healthProfile?.declarationStatus !== "context_declared";

export function EventClearanceReview({ id }: { id: string }) {
  const endpoint = `/api/admin/retreats/${id}/clearance`;
  const { data, error, reload } = useHubData<Review[]>(endpoint);
  const [message, setMessage] = useState("");
  const [clearing, setClearing] = useState(false);
  const ready = (data || []).filter(nothingDeclared);
  const order = (review: Review) =>
    !isCurrent(review)
      ? 2
      : review.status === "pending_review"
        ? 0
        : review.status === "ready"
          ? 1
          : 3;
  const reviews = [...(data || [])].sort(
    (a, b) => order(a) - order(b) || name(a).localeCompare(name(b))
  );

  async function clearEveryone() {
    setClearing(true);
    setMessage("");
    let cleared = 0;
    try {
      for (let index = 0; index < ready.length; index += BATCH) {
        const result = await hubRequest<Outcome[]>(endpoint, {
          entries: ready
            .slice(index, index + BATCH)
            .map((review) => ({ id: review.id, healthRevision: review.healthRevision })),
          status: "cleared",
        });
        cleared += result.filter((item) => item.cleared).length;
      }
      const left = ready.length - cleared;
      setMessage(
        `${cleared} ${cleared === 1 ? "person" : "people"} cleared and emailed.${left ? ` ${left} changed their information meanwhile and need another look.` : ""}`
      );
    } catch (failure) {
      setMessage(
        `${cleared ? `${cleared} cleared before a problem: ` : ""}${failure instanceof Error ? failure.message : "Unable to save"}`
      );
    } finally {
      setClearing(false);
      reload();
    }
  }

  return (
    <AdminLayout title="Event health clearance">
      <div className="mx-auto max-w-3xl space-y-6 p-6">
        <Link className="inline-block underline" href={`/admin/retreats/${id}`}>
          Back to the event
        </Link>
        <h1 className="text-3xl">Event health clearance</h1>
        <p className="text-muted-foreground">
          Nobody can take part until you&apos;ve cleared them. Each person is emailed your decision,
          without any health details.
        </p>
        {error && <p role="alert">{error}</p>}
        <p role="status">{message}</p>
        {ready.length ? (
          <section className={panelClass}>
            <h2>Nothing to declare</h2>
            <p>
              {ready.length === 1
                ? "1 person has confirmed they have nothing to declare."
                : `${ready.length} people have confirmed they have nothing to declare.`}
            </p>
            <Button disabled={clearing} onClick={() => void clearEveryone()}>
              {clearing ? "Clearing…" : "Clear everyone with nothing to declare"}
            </Button>
          </section>
        ) : null}
        {data?.length === 0 && (
          <p>No participants have submitted health confirmation for this event yet.</p>
        )}
        {reviews.map((r) => (
          <article key={r.id} className={panelClass}>
            <h2>{name(r)}</h2>
            <p>
              {isCurrent(r)
                ? adminClearanceLabels[r.status]
                : "Waiting for them to confirm their updated information"}
            </p>
            <details open={isCurrent(r) && r.status === "pending_review"}>
              <summary>Review current health information</summary>
              <p>{r.user.healthProfile?.additionalNotes}</p>
              <ul>
                {r.user.healthProfile?.selections.map((s) => (
                  <li key={s.id}>
                    {s.conditionKey}: {s.detail}
                  </li>
                ))}
              </ul>
            </details>
            {isCurrent(r) ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  try {
                    const result = await hubRequest<Outcome[]>(endpoint, {
                      entries: [{ id: r.id, healthRevision: r.healthRevision }],
                      status: f.get("status"),
                      considerations: f.get("considerations"),
                    });
                    setMessage(
                      result[0]?.cleared
                        ? `Review saved for ${name(r)}`
                        : result[0]?.reason || "Unable to save"
                    );
                    reload();
                  } catch (e) {
                    setMessage(e instanceof Error ? e.message : "Unable to save");
                  }
                }}
              >
                <label>
                  Decision
                  <select
                    className="block rounded border p-2"
                    name="status"
                    defaultValue={awaitingClearance(r.status) ? "cleared" : r.status}
                  >
                    <option value="cleared">Cleared</option>
                    <option value="cleared_with_considerations">Cleared with considerations</option>
                    <option value="not_cleared">Not currently cleared</option>
                  </select>
                </label>
                <label>
                  Considerations (attendees don&apos;t see these)
                  <textarea
                    className="block w-full rounded border p-2"
                    name="considerations"
                    defaultValue={r.considerations}
                  />
                </label>
                <Button type="submit">Save individual clearance</Button>
              </form>
            ) : null}
          </article>
        ))}
      </div>
    </AdminLayout>
  );
}
