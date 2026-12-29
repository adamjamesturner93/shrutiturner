import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// Builds the site as production does and serves it only on this computer. The tests open it at its
// real address inside the test browser, where every outside request is answered by a stand-in.
export const origin = "http://127.0.0.1:3713";
const env = {
  ...process.env,
  VERCEL_ENV: "production",
  SITE_STAGE: "live",
  ANALYTICS_POLICY_EFFECTIVE_DATE: "2026-01-01",
  NEXT_PUBLIC_SITE_URL: "https://shrutiturner.co.uk",
  NEXT_PUBLIC_APP_URL: "https://shrutiturner.co.uk",
  AUTH_URL: "https://shrutiturner.co.uk",
  AUTH_SECRET: "local-production-test-secret-local-only",
  AUTH_TRUST_HOST: "true",
  CONTENTFUL_SPACE_ID: "local-tests",
  CONTENTFUL_DELIVERY_TOKEN: "local-tests",
  POSTMARK_API_TOKEN: "local-tests",
  POSTMARK_FROM_EMAIL: "test@example.com",
  STRIPE_SECRET_KEY: "sk_test_local",
  NODE_OPTIONS: `--import ${resolve("tests/helpers/contentful-double.mjs")}`,
} as Record<string, string>;

export default defineConfig({
  ...base,
  testDir: "./tests/e2e/production",
  testIgnore: [],
  workers: 2,
  use: { ...devices["Pixel 7"], baseURL: "https://shrutiturner.co.uk" },
  projects: [{ name: "mobile" }],
  webServer:
    process.env.PLAYWRIGHT_SKIP_WEBSERVER === "1"
      ? undefined
      : {
          command:
            "node scripts/test-db.mjs reset && pnpm exec tsx tests/helpers/seed-events.ts && pnpm exec next build && pnpm exec next start --port 3713",
          url: `${origin}/refund-policy`,
          reuseExistingServer: false,
          timeout: 300_000,
          env,
        },
});
