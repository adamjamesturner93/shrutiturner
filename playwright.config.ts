import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { pointAtTestDatabase } from "./scripts/test-db.mjs";

const PORT = Number(process.env.PLAYWRIGHT_PORT || 3001);
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${PORT}`;

function loadEnvFile() {
  const envPath = ".env";
  if (!existsSync(envPath)) return;

  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex < 0) continue;

    const key = trimmed.slice(0, separatorIndex).trim();
    if (!key || process.env[key]) continue;

    process.env[key] = trimmed
      .slice(separatorIndex + 1)
      .trim()
      .replace(/^['"]|['"]$/g, "");
  }
}

loadEnvFile();
// Browser tests write bookings and accounts, so they never use the database named in .env.
pointAtTestDatabase();

// Without a Contentful key, the server answers from the seed content in contentful/seed.
export const contentful = process.env.CONTENTFUL_DELIVERY_TOKEN
  ? {}
  : {
      CONTENTFUL_SPACE_ID: "local-tests",
      CONTENTFUL_DELIVERY_TOKEN: "local-tests",
      NODE_OPTIONS: `--import ${resolve("tests/helpers/contentful-double.mjs")}`,
    };

export default defineConfig({
  testDir: "./tests/e2e",
  testIgnore: [
    "**/emails/**",
    "**/video/**",
    "**/retreat-ux/**",
    "**/events/**",
    "**/production/**",
  ], // These suites use standalone configurations.
  timeout: 60_000,
  workers: 3,
  expect: {
    // The first visit to each page waits for the development server to compile it.
    timeout: 15_000,
  },
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer:
    process.env.PLAYWRIGHT_SKIP_WEBSERVER === "1"
      ? undefined
      : {
          command: `node scripts/test-db.mjs reset && pnpm exec next dev --port ${PORT}`,
          url: BASE_URL,
          reuseExistingServer: false,
          timeout: 240_000,
          stdout: "pipe",
          stderr: "pipe",
          env: {
            ...process.env,
            ...contentful,
            // So that the page where Shruti says who came can be tested.
            ANONYMOUS_TOTALS: "on",
            NEXT_PUBLIC_E2E_TEST_MODE: process.env.NEXT_PUBLIC_E2E_TEST_MODE || "1",
            NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || BASE_URL,
          },
        },
});
