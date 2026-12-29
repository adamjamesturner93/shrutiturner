import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// Stirling and paired-workshop journeys against a local *_test database, with a local stand-in for
// Stripe and captured emails. By default no request leaves this computer for payments or email.
const appUrl = "http://127.0.0.1:3712";
const stripeUrl = "http://127.0.0.1:3798";
// STRIPE_SANDBOX=1 uses the Stripe CLI's signed-in sandbox instead of the stand-in. Set
// STRIPE_WEBHOOK_SECRET from `stripe listen --print-secret`.
const sandbox = process.env.STRIPE_SANDBOX === "1";
process.env.PLAYWRIGHT_BASE_URL = appUrl;
const env = {
  ...process.env,
  PROGRAMME_TEST_MODE: "1",
  PROGRAMME_TEST_PROVIDER_URL: stripeUrl,
  STRIPE_WEBHOOK_SECRET: sandbox ? process.env.STRIPE_WEBHOOK_SECRET : "whsec_local_events",
  STRIPE_DOUBLE_PORT: "3798",
  STRIPE_DOUBLE_APP_URL: appUrl,
  NEXT_PUBLIC_SITE_URL: appUrl,
  NEXT_PUBLIC_APP_URL: appUrl,
  AUTH_URL: appUrl,
  CONTENTFUL_SPACE_ID: "local-events",
  CONTENTFUL_DELIVERY_TOKEN: "local-events",
  NODE_OPTIONS: `--import ${resolve("tests/e2e/events/contentful-double.mjs")}`,
  SITE_STAGE: "live",
  NEXT_PUBLIC_E2E_TEST_MODE: "1",
} as Record<string, string>;

export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: sandbox ? "sandbox.spec.ts" : "journeys.spec.ts",
  testDir: "./tests/e2e/events",
  globalSetup: "./tests/e2e/events/seed.ts",
  workers: 2,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: { baseURL: appUrl, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: `node tests/e2e/events/stripe-${sandbox ? "sandbox" : "double"}.mjs`,
      url: `${stripeUrl}/health`,
      reuseExistingServer: false,
      env,
    },
    {
      command: "pnpm exec next dev --port 3712",
      url: `${appUrl}/refund-policy`,
      reuseExistingServer: false,
      timeout: 180_000,
      env,
    },
  ],
});
