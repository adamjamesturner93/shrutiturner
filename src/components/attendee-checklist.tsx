import { CheckCircle2, Circle, Clock3 } from "lucide-react";
import type { getOwnRetreatRegistration } from "@/lib/retreats/registration-service";

type Registration = Awaited<ReturnType<typeof getOwnRetreatRegistration>>;
type Step = { label: string; detail: string; state: "done" | "waiting" | "todo" };

/** Everything one person has to do before an event, in order. */
export function getChecklistSteps(
  registration: Pick<
    Registration,
    "linked" | "residential" | "practicalConfirmedAt" | "clearance" | "setup"
  >
): Step[] {
  const { clearance } = registration;
  const step = (label: string, done: boolean, detail: string): Step => ({
    label,
    detail: done ? "Done" : detail,
    state: done ? "done" : "todo",
  });
  const checked = clearance.status !== "pending_confirmation";
  return [
    ...(registration.residential
      ? [
          step(
            "Contact, food and access details",
            Boolean(registration.practicalConfirmedAt),
            "Fill these in below"
          ),
        ]
      : registration.linked
        ? []
        : [step("Add your place to My Studio", false, "Use the button below")]),
    step("Account details and agreements", registration.setup.complete, "Complete these below"),
    ...(clearance.required
      ? [
          step(
            "Health check",
            checked,
            registration.setup.complete && registration.linked
              ? "Confirm your information below"
              : "Available once the steps above are done"
          ),
          clearance.canExercise
            ? step("Shruti's review", true, "")
            : {
                label: "Shruti's review",
                detail: !checked
                  ? "Starts when your health check is done"
                  : clearance.status === "not_cleared"
                    ? "Shruti would like to talk to you first. Please reply to the email about it."
                    : "Waiting for Shruti. There's nothing else for you to do, and you'll get an email.",
                state: "waiting" as const,
              },
        ]
      : []),
  ];
}

const icons = { done: CheckCircle2, waiting: Clock3, todo: Circle };
const stateLabels = { done: "Done", waiting: "Waiting", todo: "To do" };

export function AttendeeChecklist({ registration }: { registration: Registration }) {
  const steps = getChecklistSteps(registration);
  return (
    <section className="marketing-panel rounded-3xl p-6" aria-labelledby="checklist-heading">
      <h2 id="checklist-heading" className="text-2xl">
        Your checklist
      </h2>
      <ol className="mt-4 space-y-4">
        {steps.map((step) => {
          const Icon = icons[step.state];
          return (
            <li key={step.label} className="flex items-start gap-3">
              <Icon
                aria-hidden="true"
                className={`mt-0.5 h-5 w-5 shrink-0 ${step.state === "done" ? "text-brand-accent" : "text-muted-foreground"}`}
              />
              <div>
                <p className="font-medium">
                  <span className="sr-only">{stateLabels[step.state]}: </span>
                  {step.label}
                </p>
                <p className="text-muted-foreground text-sm">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {registration.linked ? (
        <a
          className="mt-5 inline-block min-h-6 underline"
          href={`/api/retreats/bookings/${registration.bookingId}/calendar`}
        >
          Add this event to your calendar
        </a>
      ) : null}
    </section>
  );
}
