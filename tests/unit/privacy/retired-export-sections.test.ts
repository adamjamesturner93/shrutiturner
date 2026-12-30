import { expect, it, vi } from "vitest";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { privacyRequest: { findUnique } } }));

import { downloadPrivacyExportRequest } from "@/lib/privacy/service";

const currentSections = {
  account: { id: "user" },
  billingEvents: [],
  newsletter: null,
  blogComments: [],
  blogReactions: [],
  healthProfile: null,
  healthRevisions: [],
  consentHistory: [],
  retreatBookings: [],
  privacyRequests: [],
  coachingApplications: [],
  contactSubmissions: [],
  giftPurchases: [],
};

function storedExport(retiredSections: Record<string, unknown> = {}) {
  return {
    id: "request",
    type: "export",
    status: "completed",
    userId: "user",
    actorUserId: "admin",
    generatedAt: new Date("2026-06-01T09:00:00Z"),
    summaryChecksum: "checksum",
    summaryJson: { ...currentSections, ...retiredSections },
    exportSectionsJson: null,
    exportRowCountsJson: null,
  };
}

it("keeps class and membership data in exports made before those tables were dropped", async () => {
  findUnique.mockResolvedValue(storedExport({ memberships: [{ id: "m" }], classBookings: [] }));

  const { archive } = await downloadPrivacyExportRequest("request");
  const text = Buffer.from(archive).toString("latin1");

  expect(text).toContain("memberships.json");
  expect(text).toContain("class-bookings.json");
});

it("leaves those sections out of newer exports", async () => {
  findUnique.mockResolvedValue(storedExport());

  const { archive } = await downloadPrivacyExportRequest("request");
  const text = Buffer.from(archive).toString("latin1");

  expect(text).toContain("account.json");
  expect(text).not.toContain("memberships.json");
});
