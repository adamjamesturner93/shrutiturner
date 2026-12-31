import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("@/views/dashboard/workshop-setup", () => ({
  WorkshopSetupPage: ({ children }: { children: ReactNode }) =>
    createElement("main", null, children),
}));
vi.mock("@/views/dashboard/event-onboarding", () => ({
  EventOnboarding: () => createElement("p", null, "Health check form"),
}));
import { getChecklistSteps } from "@/components/attendee-checklist";
import { RetreatRegistration } from "@/views/dashboard/retreat-registration";
function renderRegistration(linked: boolean) {
  const props = {
    initialData: {
      linked,
      residential: false,
      attendeeId: "attendee",
      bookingId: "booking",
      practical: {},
      practicalConfirmedAt: null,
      setup: { complete: false },
      clearance: { required: true, status: "pending_confirmation", canExercise: false },
    },
    healthProfile: {},
  } as Parameters<typeof RetreatRegistration>[0];
  return renderToStaticMarkup(createElement(RetreatRegistration, props));
}
it("does not ask a linked workshop attendee to link their place again", () => {
  expect(renderRegistration(true)).not.toContain("Your workshop place");
  expect(renderRegistration(true)).not.toContain("Add this workshop");
});
it("explains the claim action only for an unlinked attendee", () => {
  expect(renderRegistration(false)).toContain("Add this workshop to My Studio");
  expect(renderRegistration(false)).toContain("does not make a new booking");
});

type Registration = Parameters<typeof getChecklistSteps>[0];
const steps = (change: object = {}) =>
  getChecklistSteps({
    linked: true,
    residential: true,
    practicalConfirmedAt: "2027-01-01",
    setup: { complete: true },
    clearance: { required: true, status: "pending_confirmation", canExercise: false },
    ...change,
  } as Registration).map(({ label, state }) => `${label}: ${state}`);
it("lists every step in order and stays unfinished until Shruti has reviewed", () => {
  expect(steps()).toEqual([
    "Contact, food and access details: done",
    "Account details and agreements: done",
    "Health check: todo",
    "Shruti's review: waiting",
  ]);
  const clearance = { required: true, status: "ready", canExercise: false };
  expect(steps({ clearance }).slice(2)).toEqual(["Health check: done", "Shruti's review: waiting"]);
  expect(
    steps({ clearance: { ...clearance, status: "cleared", canExercise: true } }).slice(2)
  ).toEqual(["Health check: done", "Shruti's review: done"]);
});
it("leaves out steps an event doesn't need", () => {
  const clearance = { required: false, status: "cleared", canExercise: true };
  expect(steps({ residential: false, clearance })).toEqual([
    "Account details and agreements: done",
  ]);
});
