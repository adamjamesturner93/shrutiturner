import { test as base, expect, chromium, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";

// Opt-in: the real Google tag, downloaded separately, talks to a local server that stands in for
// every host, so nothing reaches Google or production. A real server is needed because Playwright
// interception misses requests sent while a page unloads. Run with REAL_GTAG_FILE=/path/to/gtag.js.
const asset = process.env.REAL_GTAG_FILE;
base.skip(!asset, "Requires a separately downloaded real Google tag asset");
base.describe.configure({ mode: "parallel" });

const compile = (name: string) =>
  ts.transpileModule(readFileSync(`src/lib/analytics/${name}.ts`, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
const harness = `(() => { const modules={}; ${["contracts", "attribution", "storage", "client"].map((name) => `{const exports={};((exports,require)=>{${compile(name)}})(exports,name=>modules[name.replace('./','')]);modules['${name}']=exports;}`).join("\n")}window.analytics=modules.client;window.addEventListener('message',modules.client.receiveAnalyticsMessage);modules.client.installNavigationGuard();})();`;

type Hit = Record<string, string>;
const test = base.extend<{ site: { page: Page; hits: Hit[] } }>({
  site: async ({ viewport }, provide) => {
    const dir = mkdtempSync(join(tmpdir(), "analytics-spec-"));
    const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert].concat([
        "-days",
        "1",
        "-subj",
        "/CN=shrutiturner.co.uk",
      ]),
      { stdio: "ignore" }
    );
    const hits: Hit[] = [];
    const server = createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (request, response) => {
        const url = new URL(request.url!, `https://${request.headers.host}`);
        let body = "";
        request.on("data", (chunk) => (body += chunk));
        request.on("end", () => {
          if (url.pathname === "/gtag/js") {
            response.setHeader("content-type", "text/javascript");
            response.end(readFileSync(asset!));
          } else if (url.hostname === "shrutiturner.co.uk") {
            response.setHeader("content-type", "text/html");
            response.end(
              `<!doctype html><title>${url.pathname} | Shruti Turner</title><h1>Fixture</h1>${url.pathname.startsWith("/api") ? "" : '<div style="height:4000px"></div>'}`
            );
          } else {
            if (url.pathname.endsWith("/g/collect"))
              for (const line of body.split(/\r?\n/))
                hits.push({
                  ...Object.fromEntries(url.searchParams),
                  ...Object.fromEntries(new URLSearchParams(line)),
                });
            response.statusCode = 204;
            response.end();
          }
        });
      }
    );
    // Node drops idle connections after 5s, which would lose a beacon sent as the page unloads.
    server.keepAliveTimeout = 60000;
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const browser = await chromium.launch({
      args: [`--host-resolver-rules=MAP * 127.0.0.1:${port}`],
    });
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport });
    await provide({ page: await context.newPage(), hits });
    await browser.close();
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true });
  },
});

async function open(page: Page, path: string) {
  await page.goto(`https://shrutiturner.co.uk${path}`);
  await page.addScriptTag({ content: harness });
}
const run = (page: Page, code: string) => page.evaluate(code);
const accept = "analytics.saveConsent('granted');analytics.syncAnalytics(true)";
const leave = async (page: Page) => {
  await page.goto("about:blank");
  await page.waitForTimeout(500);
};
const events = (hits: Hit[], name: string) => hits.filter((hit) => hit.en === name);
const paths = (hits: Hit[]) => hits.map((hit) => new URL(hit.dl).pathname);
const engaged = (hits: Hit[], path: string) =>
  hits
    .filter((hit) => new URL(hit.dl).pathname === path)
    .reduce((sum, hit) => sum + Number(hit._et || 0), 0);

test("focus time goes to the page that earned it, in one session", async ({
  site: { page, hits },
}) => {
  await open(page, "/coaching?email=private%40example.com#secret");
  await run(page, accept);
  await page.waitForTimeout(2500);
  await run(
    page,
    // The title settles after the client-side navigation, as it does in the app.
    "history.pushState(null,'','/about?token=secret');analytics.syncAnalytics(true);document.title='/about | Shruti Turner'"
  );
  await page.waitForTimeout(2500);
  await open(page, "/contact");
  await run(page, "analytics.syncAnalytics(true)");
  await page.waitForTimeout(2500);
  await leave(page);

  expect(events(hits, "page_view").map((hit) => [new URL(hit.dl).pathname, hit.dt])).toEqual([
    ["/coaching", "/coaching | Shruti Turner"],
    ["/about", "/about | Shruti Turner"],
    ["/contact", "/contact | Shruti Turner"],
  ]);
  for (const path of ["/coaching", "/about", "/contact"]) {
    expect(engaged(hits, path)).toBeGreaterThan(1500);
    expect(engaged(hits, path)).toBeLessThan(4000);
  }
  for (const hit of hits) expect(hit.dt).toBe(`${new URL(hit.dl).pathname} | Shruti Turner`);
  expect(new Set(hits.map((hit) => hit.sid)).size).toBe(1);
  expect(hits.filter((hit) => hit._ss).length).toBe(1);
  expect(events(hits, "scroll")).toEqual([]);
  expect(JSON.stringify(hits)).not.toMatch(/private|secret|token|Website analytics/);
});

test("a background page earns no engagement until the visitor returns", async ({
  site: { page, hits },
}) => {
  await open(page, "/coaching");
  await run(page, `document.hasFocus=()=>false;${accept}`);
  await page.waitForTimeout(2500);
  await run(
    page,
    "history.pushState(null,'','/about');document.title='/about | Shruti Turner';analytics.syncAnalytics(true)"
  );
  await page.waitForTimeout(1000);
  await run(page, "document.hasFocus=()=>true;dispatchEvent(new Event('focus'))");
  await page.waitForTimeout(1500);
  await run(page, "document.hasFocus=()=>false;dispatchEvent(new Event('blur'))");
  await page.waitForTimeout(1500);
  await leave(page);
  expect(paths(events(hits, "page_view"))).toEqual(["/coaching", "/about"]);
  expect(engaged(hits, "/coaching")).toBeLessThan(100);
  expect(engaged(hits, "/about")).toBeGreaterThan(1200);
  expect(engaged(hits, "/about")).toBeLessThan(2200);
});

test("scroll is sent once, only when the visitor reaches the end", async ({
  site: { page, hits },
}) => {
  await open(page, "/coaching");
  await run(page, accept);
  await page.waitForTimeout(1500);
  await run(page, "scrollTo(0,500)");
  await page.waitForTimeout(300);
  await run(page, "scrollTo(0,99999)");
  await page.waitForTimeout(300);
  await run(page, "scrollTo(0,0)");
  await page.waitForTimeout(300);
  await run(page, "scrollTo(0,99999)");
  await page.waitForTimeout(300);
  await leave(page);
  expect(
    events(hits, "scroll").map((hit) => [new URL(hit.dl).pathname, hit["epn.percent_scrolled"]])
  ).toEqual([["/coaching", "90"]]);
});

test("denial, withdrawal and private routes send nothing further", async ({
  site: { page, hits },
}) => {
  await open(page, "/coaching");
  await run(page, "analytics.saveConsent('denied');analytics.syncAnalytics(true)");
  await page.waitForTimeout(1200);
  await leave(page);
  expect(hits).toEqual([]);

  await open(page, "/coaching");
  await run(page, accept);
  await page.waitForTimeout(2000);
  // Private routes stop collection; time already earned on the public page may still be sent.
  await run(page, "history.pushState(null,'','/dashboard/health');analytics.syncAnalytics(true)");
  await page.waitForTimeout(1500);
  expect([...new Set(paths(hits))]).toEqual(["/coaching"]);

  await run(page, "history.pushState(null,'','/about');analytics.syncAnalytics(true)");
  await page.waitForTimeout(2000);
  const before = hits.length;
  await run(page, "analytics.saveConsent('denied');analytics.syncAnalytics(true)");
  await leave(page);
  expect(hits.length).toBe(before);
  expect((await page.context().cookies()).filter((c) => c.name.startsWith("_ga"))).toEqual([]);
});

test("a purchase interrupted before the tag loads is sent once on refresh", async ({
  site: { page, hits },
}) => {
  const buy =
    "analytics.syncAnalytics(true);analytics.track('purchase',{transaction_id:'t1',value:35,currency:'GBP'},'t1');";
  await open(page, "/coaching");
  await run(page, `analytics.saveConsent('granted');${buy}`);
  await leave(page); // Interrupted straight away.
  for (let visit = 0; visit < 2; visit++) {
    await open(page, "/coaching");
    await run(page, buy + buy);
    await page.waitForTimeout(1500);
    await run(page, buy);
    await leave(page);
  }
  expect(
    events(hits, "purchase").map((hit) => [hit["ep.transaction_id"], hit["epn.value"], hit.cu])
  ).toEqual([["t1", "35", "GBP"]]);
});
