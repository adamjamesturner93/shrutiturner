// Controls the throwaway test database: up, reset (rebuild and seed), dev or down.
// It never reads .env, so it cannot reach the development database or a remote one.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import pg from "pg";

const defaultUrl = "postgresql://postgres:postgres@127.0.0.1:5436/shrutiturner_test";

/** The only database automated tests may use. Refuses anything not local or not named *_test. */
export function testDatabaseUrl() {
  const url = new URL(process.env.TEST_DATABASE_URL || defaultUrl);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !/^\/\w+_test$/.test(url.pathname))
    throw new Error("Tests need a local database whose name ends in _test.");
  return url.href;
}

/**
 * Points this process, and anything it starts, at the test database. Also blanks the Daily key, so
 * tests cannot create or change rooms in a real account. Blank, not deleted: Next.js would otherwise
 * read it from .env again.
 */
export function pointAtTestDatabase() {
  process.env.DATABASE_URL = process.env.DIRECT_URL = testDatabaseUrl();
  process.env.DAILY_API_KEY = "";
}

const run = (command, ...args) => execFileSync(command, args, { stdio: "inherit" });
const compose = (...args) => run("docker", "compose", "-f", "docker-compose.test.yml", ...args);

/**
 * An empty copy for tests that act on everyone at once, such as deletion. They'd otherwise change
 * what other tests are using.
 */
export const separateDatabaseUrl = () => testDatabaseUrl().replace(/_test$/, "_separate_test");

async function copyForSeparateTests() {
  const nameOf = (url) => `"${new URL(url).pathname.slice(1)}"`;
  const admin = new URL(testDatabaseUrl());
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.href });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${nameOf(separateDatabaseUrl())} WITH (FORCE)`);
    await client.query(
      `CREATE DATABASE ${nameOf(separateDatabaseUrl())} TEMPLATE ${nameOf(testDatabaseUrl())}`
    );
  } finally {
    await client.end();
  }
}

export async function resetTestDatabase({ separate = false } = {}) {
  pointAtTestDatabase();
  if (!process.env.TEST_DATABASE_URL) compose("up", "-d", "--wait");
  run("pnpm", "exec", "prisma", "db", "execute", "--file", "scripts/sql/empty-test-db.sql");
  run("pnpm", "exec", "prisma", "migrate", "deploy");
  if (separate) await copyForSeparateTests();
  run("pnpm", "exec", "tsx", "prisma/seed.ts");
  run("pnpm", "exec", "tsx", "tests/helpers/seed-workshop.ts");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const action = process.argv[2];
  if (action === "up") compose("up", "-d", "--wait");
  else if (action === "reset") await resetTestDatabase();
  else if (action === "dev") {
    // The website on the test database, for the browser suites that expect it on port 3000.
    await resetTestDatabase();
    run("pnpm", "exec", "next", "dev");
  } else if (action === "down") compose("down", "-v");
  else throw new Error("Use: node scripts/test-db.mjs up | reset | dev | down");
}
