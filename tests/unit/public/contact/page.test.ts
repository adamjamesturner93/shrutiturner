import { expect, it, vi } from "vitest";

vi.mock("@/lib/retreats/service", () => ({
  listOperationalRetreats: async () => [{ slug: "example-event", title: "Example event" }],
}));
vi.mock("@/views/contact", () => ({ ContactPage: () => null }));
const { default: Page } = await import("@/app/(public)/contact/page");

it.each([
  ["example-event", "Example event"],
  ["Example event", "Example event"],
  ["unpublished", undefined],
  ["", undefined],
])("only passes validated event context for %s", async (retreat, expected) => {
  const form = Page({ searchParams: Promise.resolve({ retreat }) }).props.children;
  const view = await form.type(form.props);
  expect(view.props.retreat).toBe(expected);
});

it.each([
  ["example-event", "accessibility", "Example event", "accessibility"],
  ["unpublished", "accessibility", undefined, "accessibility"],
  ["example-event", "<script>", "Example event", undefined],
])("validates event %s and topic %s together", async (retreat, topic, event, expected) => {
  const form = Page({ searchParams: Promise.resolve({ retreat, topic }) }).props.children;
  const view = await form.type(form.props);
  expect(view.props).toMatchObject({ retreat: event, topic: expected });
});
