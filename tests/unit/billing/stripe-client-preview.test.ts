import { afterEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ STRIPE_SECRET_KEY: "", STRIPE_REQUEST_TIMEOUT_MS: 1000 }));
vi.mock("@/lib/env", () => ({ env }));

import { getStripeClient } from "@/lib/billing/stripe-client";

afterEach(() => vi.unstubAllEnvs());

it("refuses a live Stripe key on a preview deployment only", () => {
  env.STRIPE_SECRET_KEY = ["sk", "live", "example"].join("_");
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(() => getStripeClient()).toThrow("STRIPE_LIVE_KEY_IN_PREVIEW");
  vi.stubEnv("VERCEL_ENV", "production");
  expect(() => getStripeClient()).not.toThrow();
});

it("allows a sandbox key on a preview deployment", () => {
  env.STRIPE_SECRET_KEY = ["sk", "test", "example"].join("_");
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(() => getStripeClient()).not.toThrow();
});
