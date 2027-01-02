import { describe, expect, it } from "vitest";
import {
  CURRENT_HEALTH_DATA_CONSENT_VERSION,
  HEALTH_DATA_CONSENT,
  LEGAL_DOCUMENTS_BY_SLUG,
  TOTALS_CONSENT_VERSION,
} from "@/data/legal-documents";
import { withAnalyticsPolicy } from "@/lib/analytics/policy";
import { parseLegalDocumentBody } from "@/lib/content/structured-text";

const policy = LEGAL_DOCUMENTS_BY_SLUG.privacy;

describe("the privacy policy", () => {
  it("keeps its 11 sections in order", () => {
    const numbers = parseLegalDocumentBody(policy.body).flatMap((block) =>
      block.type === "heading" && block.level === 2 ? [Number.parseInt(block.text, 10)] : []
    );
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("gives the agreed periods", () => {
    for (const words of [
      "health information after 6 months without activity, and your account after 12 months",
      "until 3 years after your last activity ended",
      "email you 30 days and 7 days before",
      "payment records on our website for 3 years",
      "live event chat for 30 days",
      "leaves our backups within 90 days",
    ])
      expect(policy.body).toContain(words);
    expect(policy.body).not.toContain("undefined");
  });

  it("explains anonymous totals in the agreed words", () => {
    expect(policy.body).toContain(
      "We also use your information, including health information, to produce anonymous totals, such as how many people with a health condition we've supported. We may keep these and use them in our marketing. They can't be used to identify you."
    );
  });

  it("shows its own date when it's newer than the analytics section", () => {
    const shown = withAnalyticsPolicy(policy, "2026-10-22");
    expect(shown.effectiveDate).toBe(policy.effectiveDate);
    expect(shown.body).toContain("Optional website analytics");
    expect(
      withAnalyticsPolicy({ ...policy, effectiveDate: "2026-08-13" }, "2026-10-22")
    ).toMatchObject({ effectiveDate: "2026-10-22" });
  });
});

it("asks for health consent in words that cover the record and the totals", () => {
  expect(HEALTH_DATA_CONSENT.description).toContain("3 years after my last activity ends");
  expect(HEALTH_DATA_CONSENT.description).toContain("anonymous totals");
  expect(TOTALS_CONSENT_VERSION).toBe(CURRENT_HEALTH_DATA_CONSENT_VERSION);
});
