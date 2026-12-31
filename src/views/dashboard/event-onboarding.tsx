"use client";
import { DelayedHubLoading } from "@/components/hub/loading";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { HealthProfileEditor } from "@/components/health-profile-editor";
import { normalizeHealthProfile } from "@/data/health-profile-data";
import type { HealthProfile } from "@/data/health-profile-data";
import { useAuth } from "@/context/auth-context";
import { useHubData, hubRequest, panelClass } from "@/components/hub/use-hub-data";
import type { getEventOnboarding } from "@/lib/retreats/offering-clearance";
import { StatusPill, eyebrow } from "@/components/hub/visuals";
import { clearanceLabels } from "@/lib/retreats/clearance-policy";
type Onboarding = Awaited<ReturnType<typeof getEventOnboarding>>;

export function EventOnboarding({
  id,
  embedded = false,
  onConfirmed,
}: {
  id: string;
  /** Inside the setup checklist, which already shows the title and progress. */
  embedded?: boolean;
  onConfirmed?: () => void;
}) {
  const endpoint = `/api/me/events/${id}/onboarding`;
  const { data, error, reload } = useHubData<Onboarding>(endpoint);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState(false);
  const { acceptHealthDataConsent } = useAuth();
  async function save(profile: HealthProfile, consent: boolean) {
    if (consent) await acceptHealthDataConsent();
    const response = await fetch("/api/me/health-profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    if (!response.ok) throw new Error("Please check your health information and consent.");
    setEditing(false);
    reload();
    // Changed information needs confirming again, so the checklist may have moved back a step.
    onConfirmed?.();
  }
  return (
    <section className="space-y-5">
      {embedded ? null : (
        <div className="space-y-2">
          <p className={eyebrow}>Before you begin</p>
          <h2 className="text-3xl">Onboarding</h2>
          <p className="text-muted-foreground">
            A few practical steps so you can take part with confidence.
          </p>
        </div>
      )}
      {!data && !error && <DelayedHubLoading label="Loading onboarding" />}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          {embedded ? null : (
            <ul className="bg-secondary [&>li]:bg-background grid gap-3 rounded-2xl p-5 sm:grid-cols-2 [&>li]:rounded-xl [&>li]:p-4">
              <li>Account activated — complete</li>
              <li>
                Health confirmation and review —{" "}
                <StatusPill>
                  {clearanceLabels[data.status as keyof typeof clearanceLabels] || data.status}
                </StatusPill>
              </li>
              <li>
                Required agreements —{" "}
                {data.agreements.every((a) => a.isCurrent) ? "Complete" : "Not started"}
              </li>
            </ul>
          )}
          <article className={panelClass}>
            <h3>Your current health information</h3>
            <p>
              You only need to update information that has changed. Confirm it separately for this
              offering.
            </p>
            {editing ? (
              <HealthProfileEditor profile={normalizeHealthProfile(data.health)} onSave={save} />
            ) : (
              <>
                <p>
                  {data.health.declarationStatus === "incomplete"
                    ? "Please complete your health questionnaire."
                    : "Use the button below to review your current health profile."}
                </p>
                <Button onClick={() => setEditing(true)}>
                  Review or update health questionnaire
                </Button>
              </>
            )}
          </article>
          <form
            className={panelClass}
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await hubRequest(endpoint, {
                  healthConfirmed: true,
                  healthRevision: data.healthRevision,
                  agreementVersion: data.agreementVersion,
                  acceptances: data.agreements.map((a) => ({
                    type: a.type,
                    policyVersionId: a.policyVersionId,
                    version: a.currentVersion,
                    acknowledged: true,
                  })),
                });
                setMessage("Your confirmation is saved. Shruti will review it and email you.");
                reload();
                onConfirmed?.();
              } catch (error) {
                setMessage(error instanceof Error ? error.message : "Unable to save");
              }
            }}
          >
            <h3>Confirm your information and agreements</h3>
            <p className="whitespace-pre-wrap">{data.refundWording}</p>
            <label className="flex gap-3">
              <input type="checkbox" required />I have reviewed my health information and confirm it
              is accurate for this offering.
            </label>
            <label className="flex gap-3">
              <input type="checkbox" required />
              <span>
                I accept the{" "}
                <Link href="/terms" className="underline">
                  terms
                </Link>
                ,{" "}
                <Link href="/health-declaration" className="underline">
                  exercise participation waiver
                </Link>
                ,{" "}
                <Link href="/privacy" className="underline">
                  health-data consent
                </Link>{" "}
                and agreements shown above.
              </span>
            </label>
            <Button type="submit" disabled={!data.healthRevision}>
              Confirm health information and agreements
            </Button>
          </form>
        </>
      )}
    </section>
  );
}
