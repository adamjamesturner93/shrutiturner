"use client";
import { useState } from "react";
import type { HealthProfile } from "@/data/health-profile-data";
import type { getOwnRetreatRegistration } from "@/lib/retreats/registration-service";
import { AttendeeChecklist } from "@/components/attendee-checklist";
import { EventOnboarding } from "@/views/dashboard/event-onboarding";
import { WorkshopSetupPage } from "@/views/dashboard/workshop-setup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Data = Awaited<ReturnType<typeof getOwnRetreatRegistration>>;
export function RetreatRegistration({
  initialData,
  healthProfile,
  claim,
}: {
  initialData: Data;
  claim?: string;
  healthProfile: HealthProfile;
}) {
  const endpoint = `/api/me/retreat-registrations/${initialData.attendeeId}${claim ? `?claim=${claim}` : ""}`;
  const [data, setData] = useState(initialData);
  const [practical, setPractical] = useState(data.practical);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [healthNotice, setHealthNotice] = useState("");
  async function refresh() {
    const response = await fetch(endpoint, { cache: "no-store" });
    if (!response.ok) return;
    const next = (await response.json()).data as Data;
    // The form closes once it is confirmed, so say here that it was saved.
    setHealthNotice(
      data.clearance.status === "pending_confirmation" &&
        ["ready", "pending_review"].includes(next.clearance.status)
        ? "Your health check is saved. Shruti will review it and email you."
        : ""
    );
    setData(next);
  }
  const { clearance } = data;
  // The health check uses details and agreements from the steps before it.
  const showHealthCheck = clearance.required && data.linked && data.setup.complete;
  async function save() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...practical, confirmed }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error?.message || result.message || "Unable to save registration.");
      setData(result.data);
      setDirty(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save registration.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <WorkshopSetupPage
      healthInformationOptional={!data.residential && !clearance.required}
      onRefresh={() => void refresh()}
      initialData={data}
      initialHealthProfile={healthProfile}
      refreshEndpoint={endpoint}
      eventLabel={data.residential ? "Retreat registration" : "Workshop registration"}
      completionBlocked={
        dirty ||
        !data.linked ||
        (data.residential && !data.practicalConfirmedAt) ||
        !clearance.canExercise
      }
      continueHref={
        data.residential ? "/dashboard/retreats" : `/dashboard/retreats/${data.bookingId}/live`
      }
      continueLabel={data.residential ? "Back to my retreats" : "Open workshop room"}
    >
      <AttendeeChecklist registration={data} />
      <p
        role="status"
        className={
          healthNotice
            ? "rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
            : "sr-only"
        }
      >
        {healthNotice}
      </p>
      {data.residential || !data.linked ? (
        <section className="marketing-panel rounded-3xl p-6">
          <h2 className="text-2xl">
            {data.residential ? "Your registration" : "Your workshop place"}
          </h2>
          <p className="text-muted-foreground mt-2">
            Only you and authorised staff can see the private details you provide here. The
            purchaser can see whether your registration is complete.
          </p>
          {data.residential ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {(
                [
                  ["phone", "Your phone"],
                  ["emergencyContactName", "Emergency contact name"],
                  ["emergencyContactPhone", "Emergency contact phone"],
                  ["dietaryRequirements", "Dietary requirements (leave blank if none)"],
                  ["mobilityNeeds", "Access or mobility needs (leave blank if none)"],
                ] as const
              ).map(([key, label]) => (
                <div key={key}>
                  <Label htmlFor={key}>{label}</Label>
                  <Input
                    id={key}
                    value={practical[key]}
                    onChange={(event) => {
                      setPractical({ ...practical, [key]: event.target.value });
                      setConfirmed(false);
                      setDirty(true);
                    }}
                  />
                </div>
              ))}
            </div>
          ) : null}
          {data.residential ? (
            <label className="mt-5 flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              These are my details and I confirm they are current.
            </label>
          ) : null}
          {!data.residential && !data.linked ? (
            <p className="mt-3">
              Add your invited place to this account so you can find the workshop and join it from
              My Studio. This does not make a new booking or charge you again.
            </p>
          ) : null}
          <Button
            className="mt-4"
            onClick={() => void save()}
            disabled={saving || (data.residential && !confirmed)}
          >
            {saving
              ? "Saving…"
              : data.residential
                ? "Save my registration details"
                : "Add this workshop to My Studio"}
          </Button>
          {data.residential && data.practicalConfirmedAt && !dirty ? (
            <p role="status" className="mt-3">
              Practical details confirmed.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-destructive mt-3">
              {error}
            </p>
          ) : null}
        </section>
      ) : null}
      {showHealthCheck ? (
        <section id="health-check" className="scroll-mt-24">
          <h2 className="mb-4 text-2xl">Your health check</h2>
          {clearance.status === "pending_confirmation" ? (
            <EventOnboarding id={data.bookingId} embedded onConfirmed={() => void refresh()} />
          ) : (
            <details className="marketing-panel rounded-3xl p-6">
              <summary className="cursor-pointer font-medium">
                Review or update your health information
              </summary>
              <p className="text-muted-foreground my-3">
                If you change something, Shruti will need to review it again before you can take
                part.
              </p>
              <EventOnboarding id={data.bookingId} embedded onConfirmed={() => void refresh()} />
            </details>
          )}
        </section>
      ) : null}
    </WorkshopSetupPage>
  );
}
