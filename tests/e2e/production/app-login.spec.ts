import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { origin } from "../../../playwright.production.config";

const code = "482913";

/** Opens the built site at its real address and records everything the page tries to send. */
async function watch(page: Page) {
  const sent: string[] = [];
  const consoleText: string[] = [];
  page.on("console", (message) => consoleText.push(message.text()));
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    sent.push(
      `${request.url()} ${JSON.stringify(await request.allHeaders())} ${request.postData()}`
    );
    if (url.origin !== "https://shrutiturner.co.uk") return route.abort();
    const response = await route
      .fetch({ url: `${origin}${url.pathname}${url.search}`, maxRedirects: 0 })
      .catch(() => null);
    await (response ? route.fulfill({ response }) : route.abort()).catch(() => {});
  });
  // As for a visitor who has accepted analytics.
  await page.addInitScript(() =>
    localStorage.setItem(
      "st-analytics-v1",
      JSON.stringify({ choice: "granted", expires: Date.now() + 86400000 })
    )
  );
  return { sent, consoleText };
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await overflow()).toBeLessThanOrEqual(0);
}

test("a valid link offers the app and the code, and never sends the code", async ({ page }) => {
  const { sent, consoleText } = await watch(page);
  await page.goto(`/app/login#code=${code}`);
  const open = page.getByRole("link", { name: "Open the app" });
  await expect(open).toHaveAttribute("href", `shrutiturner://app/login#code=${code}`);
  await expect(page.locator("main").getByText(code, { exact: true })).toBeVisible();
  await expect(
    page.getByText("This link only works on the phone that asked for it.")
  ).toBeVisible();
  await expectAccessible(page);
  await page.waitForLoadState("networkidle");
  // The app opens only when asked.
  expect(page.url()).toBe(`https://shrutiturner.co.uk/app/login#code=${code}`);
  await open.click();
  await page.waitForTimeout(1500);

  await expect(page.locator('iframe[title="Analytics"]')).toHaveCount(0);
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.filter((entry) => entry.includes("googletagmanager"))).toEqual([]);
  expect(sent.filter((entry) => entry.includes(code))).toEqual([]);
  expect(consoleText.filter((entry) => entry.includes(code))).toEqual([]);
});

test("links without a valid code explain how to ask for a new one", async ({ page }) => {
  await watch(page);
  for (const hash of ["", "#code=12345", "#code=1234567", "#code=abcdef"]) {
    await page.goto("about:blank");
    await page.goto(`/app/login${hash}`);
    await expect(page.getByRole("heading", { level: 1, name: "Log in to the app" })).toBeVisible();
    await expect(page.getByText("ask for a new one in the app")).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the app" })).toHaveCount(0);
  }
  await expectAccessible(page);
});

test("Android can read the app's link permission file", async ({ request }) => {
  const file = await request.get(`${origin}/.well-known/assetlinks.json`, { maxRedirects: 0 });
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toContain("application/json");
  expect((await file.json())[0].target.package_name).toBe("uk.co.shrutiturner.app.preview");
});
