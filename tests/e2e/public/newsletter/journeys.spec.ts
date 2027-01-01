import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockNewsletterSignupCopy } from "../../helpers/newsletter";

test.beforeEach(async ({ page }) => {
  await mockNewsletterSignupCopy(page);
});

test("subscribe page submits the lead-magnet form with the expected source", async ({ page }) => {
  let requestBody: Record<string, unknown> | undefined;

  await page.route("**/api/newsletter/subscribe", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, message: "You're subscribed! Check your inbox." }),
    });
  });

  await page.goto("/subscribe");
  const mainContent = page.locator("#main-content");
  await expect(
    mainContent.getByRole("heading", {
      name: "Movement, strength and wellbeing for real life.",
    })
  ).toBeVisible();
  await expect(
    mainContent.getByRole("img", { name: "Shruti Turner smiling while hiking in Patagonia" })
  ).toBeVisible();
  await expect(
    mainContent.getByRole("heading", { name: "A little something for your inbox." })
  ).toBeVisible();
  for (const benefit of [
    "Science made accessible",
    "Practical coaching insights",
    "Honest reflections",
    "Workshops and retreats",
  ]) {
    await expect(mainContent.getByText(benefit, { exact: true })).toBeVisible();
  }
  await expect(
    mainContent.getByRole("heading", {
      name: "Your welcome gift · Rebuild Your Strength",
      exact: true,
    })
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await mainContent.getByRole("link", { name: "Join my newsletter", exact: true }).click();
  await expect(page.locator("#newsletter-signup")).toBeFocused();
  await expect(mainContent.getByLabel("First name")).toBeInViewport();
  await expect(mainContent.getByTestId("turnstile-bypass")).toBeVisible();
  const accessibilityResults = await new AxeBuilder({ page })
    .include("#main-content")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibilityResults.violations).toEqual([]);

  await mainContent.getByLabel("First name").fill("Taylor");
  await mainContent.getByLabel("Email address").fill("taylor@example.com");
  await mainContent.getByRole("checkbox").check();
  await expect(mainContent.getByRole("button", { name: "Join my newsletter" })).toBeEnabled();
  await mainContent.getByRole("button", { name: "Join my newsletter" }).click();

  await expect(page.getByRole("heading", { name: "Check your inbox." })).toBeVisible();
  await expect(
    page.getByText(/confirm your subscription and receive your welcome gift/i)
  ).toBeVisible();
  expect(requestBody).toMatchObject({
    firstName: "Taylor",
    email: "taylor@example.com",
    source: "subscribe",
    turnstileToken: "e2e-turnstile-token",
    consent: true,
    marketingOptIn: true,
  });
});

test("homepage footer signup submits with the footer source", async ({ page }) => {
  let requestBody: Record<string, unknown> | undefined;

  await page.addInitScript(() => {
    window.sessionStorage.setItem("newsletter_shown", "true");
  });

  await page.route("**/api/newsletter/subscribe", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, message: "You're subscribed! Check your inbox." }),
    });
  });

  await page.goto("/");
  const footer = page.locator("footer");
  await footer.getByPlaceholder("First name (optional)").fill("Jordan");
  await footer.getByPlaceholder("Your email address").fill("jordan@example.com");
  await footer.getByRole("checkbox").check();
  await expect(footer.getByRole("button", { name: "Join my newsletter" })).toBeEnabled();
  await footer.getByRole("button", { name: "Join my newsletter" }).click();

  await expect(
    footer.getByText(
      "Just one more step! Check your inbox to confirm your subscription and receive your welcome gift."
    )
  ).toBeVisible();
  expect(requestBody).toMatchObject({
    firstName: "Jordan",
    email: "jordan@example.com",
    source: "footer",
    turnstileToken: "e2e-turnstile-token",
  });
});

test("the phone footer stays short, keeps every link and names the current guide", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
  // The guide is chosen in Contentful, so the footer must follow it.
  await page.route("**/api/content/newsletter-signup", (route) =>
    route.fulfill({ json: { leadMagnetTitle: "A Guide Chosen In Contentful" } })
  );
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const footer = page.locator("footer").last();
    await expect(footer).toContainText("plus my free guide, A Guide Chosen In Contentful.");
    for (const name of [
      ...["About", "Coaching", "Retreats & workshops", "Blog", "Newsletter", "Contact"],
      ...["Login", "Email preferences"],
      ...["Follow on YouTube", "Follow on Instagram", "Follow on Facebook"],
      ...["Terms", "Privacy", "Cookies", "Refund policy", "Health declaration", "Acceptable use"],
    ])
      await expect(footer.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(footer.getByRole("button", { name: "Analytics preferences" })).toBeVisible();
    await expect(footer.getByTestId("turnstile-bypass")).toHaveCount(0);
    expect((await footer.boundingBox())!.height).toBeLessThan(1150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    const { violations } = await new AxeBuilder({ page })
      .include("footer")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations).toEqual([]);

    // Fields, consent, then the button, with the spam check appearing once the form is started.
    await footer.getByPlaceholder("First name (optional)").focus();
    await expect(footer.getByTestId("turnstile-bypass")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(footer.getByPlaceholder("Your email address")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(footer.getByRole("checkbox")).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await expect(footer.getByRole("button", { name: "Join my newsletter" })).toBeFocused();
  }
});

test("manual unsubscribe requires confirmation and then shows the secure-link state", async ({
  page,
}) => {
  let requestBody: Record<string, unknown> | undefined;

  await page.route("**/api/newsletter/unsubscribe", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        requested: true,
        message: "If that email is subscribed, we have sent a secure unsubscribe link.",
      }),
    });
  });

  await page.goto("/unsubscribe?email=reader@example.com");
  await expect(page.locator("footer input[type='email']")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Email preferences" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Are you sure?" })).toBeVisible();
  await page.getByRole("button", { name: "Email Me the Link" }).click();

  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  expect(requestBody).toMatchObject({
    email: "reader@example.com",
  });
});

test("token unsubscribe auto-processes on page load", async ({ page }) => {
  let requestBody: Record<string, unknown> | undefined;

  await page.route("**/api/newsletter/unsubscribe", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, email: "reader@example.com" }),
    });
  });

  await page.goto("/unsubscribe?token=test-token");

  await expect(page.getByRole("heading", { name: "You've been unsubscribed" })).toBeVisible();
  expect(requestBody).toMatchObject({
    token: "test-token",
  });
});
