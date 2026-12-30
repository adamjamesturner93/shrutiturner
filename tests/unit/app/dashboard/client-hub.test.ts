import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ClientHub } from "@/views/dashboard/client-hub";

vi.mock("@/components/dashboard-layout", () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/hub/use-hub-data", () => ({
  useHubData: () => ({
    data: {
      firstName: "Fixture",
      coaching: null,
      events: [],
      actions: [
        {
          id: "event-task",
          title: "Event task",
          href: "/dashboard/events/event",
          actionable: true,
          rank: 0,
          label: "View details",
        },
      ],
    },
  }),
}));

it("keeps the dashboard focused on coaching and events", () => {
  const html = renderToStaticMarkup(createElement(ClientHub));
  expect(html).not.toMatch(/programme/i);
  expect(html).toContain("Event task");
  expect(html).toContain('href="/retreats"');
});
