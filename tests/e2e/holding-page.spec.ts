import { expect, test } from "@playwright/test";

// Needs its own server: `pnpm run test:e2e:newsletter` starts one in holding mode.
test.skip(process.env.SITE_STAGE !== "holding", "Run with SITE_STAGE=holding");

test("holding homepage renders the launch page and submits the holding signup source", async ({
  page,
}) => {
  let requestBody: Record<string, unknown> | undefined;

  await page.route("**/api/newsletter/subscribe", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        message:
          "Just one more step! Check your inbox to confirm your subscription and receive your welcome gift.",
      }),
    });
  });

  await page.goto("/");
  // On this short page the banner covers the form until it is answered.
  await page.getByRole("button", { name: "Reject analytics" }).click();

  await expect(page.getByRole("heading", { name: "Something new is coming" })).toBeVisible();
  await expect(page.getByText(/early summer 2026/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Be the first to know" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Join my newsletter" })).toBeDisabled();

  await page.getByLabel("First name").fill("Taylor");
  await page.getByLabel("Email address").fill("taylor@example.com");
  await page.getByRole("checkbox").check();
  await expect(page.getByTestId("turnstile-bypass")).toBeVisible();
  await expect(page.getByRole("button", { name: "Join my newsletter" })).toBeEnabled();
  await page.getByRole("button", { name: "Join my newsletter" }).click();

  await expect(
    page.getByText(
      "Just one more step! Check your inbox to confirm your subscription and receive your welcome gift."
    )
  ).toBeVisible();
  await expect(page.getByText(/blog/i)).toHaveCount(0);

  expect(requestBody).toMatchObject({
    firstName: "Taylor",
    email: "taylor@example.com",
    source: "holding-page",
    consent: true,
    marketingOptIn: true,
    turnstileToken: "e2e-turnstile-token",
  });
});

test("holding mode redirects blocked public routes back to the homepage", async ({ page }) => {
  await page.goto("/blog");

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Something new is coming" })).toBeVisible();
});
