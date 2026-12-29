import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = "src/app/(app)/admin";
const pages = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) =>
  file.endsWith("page.tsx")
);

describe("admin pages", () => {
  // What a server page loads is sent to the browser whatever the page then shows.
  it.each(pages)("%s checks the login before loading anything", (file) => {
    const source = readFileSync(join(root, file), "utf8");
    const loadsData = /from "@\/lib\/.*(service|db)"/.test(source);
    if (loadsData) expect(source).toMatch(/await (requireAdmin|requireSessionUser|auth)\(\)/);
  });
  it("finds the pages", () => expect(pages.length).toBeGreaterThan(15));
});
