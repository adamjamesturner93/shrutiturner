import { expect, test } from "@playwright/test";

test("contact page submits the enquiry form and shows the success state", async ({ page }) => {
  let requestBody: Record<string, unknown> | undefined;

  await page.addInitScript(() => {
    window.sessionStorage.setItem("newsletter_shown", "true");
  });

  await page.route("**/api/contact", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, id: "contact-submission-1" }),
    });
  });

  await page.goto("/contact");
  const mainContent = page.locator("#main-content");

  await expect(mainContent.getByRole("heading", { name: "Get in touch." })).toBeVisible();
  await expect(
    mainContent.getByText(/Have a question about a retreat, workshop or class/i)
  ).toBeVisible();
  await expect(mainContent.getByTestId("turnstile-bypass")).toBeVisible();

  await mainContent.getByLabel("Your name").fill("Taylor Jordan");
  await mainContent.getByLabel("Email address").fill("taylor@example.com");
  await mainContent.locator("#contact-topic").click();
  await page.getByRole("option", { name: "Workshops, retreats or classes" }).click();
  await mainContent
    .getByLabel("Your message")
    .fill("I want to ask whether the retreat pace would suit a fluctuating condition.");
  await mainContent
    .getByLabel(/I consent to Shruti Turner using the information in this form/i)
    .check();

  await mainContent.getByRole("button", { name: "Send my message" }).click();

  await expect(
    page.getByRole("heading", {
      name: "Thank you for getting in touch. I'll get back to you within two working days.",
    })
  ).toBeVisible();
  expect(requestBody).toMatchObject({
    firstName: "Taylor",
    lastName: "Jordan",
    email: "taylor@example.com",
    interest: "workshops-retreats-classes",
    message: "I want to ask whether the retreat pace would suit a fluctuating condition.",
    contactConsent: true,
    turnstileToken: "e2e-turnstile-token",
    honeypot: "",
  });
});

test("contact page keeps its photo and intro, and preselects an event with an accessibility question", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
  await page.goto("/retreats");
  const slug = (await page
    .locator('#main-content a[href^="/retreats/"]')
    .filter({ visible: true })
    .first()
    .getAttribute("href"))!
    .split("/")[2]
    .split("?")[0];
  await page.goto(`/contact?retreat=${slug}&topic=accessibility`);
  const main = page.locator("#main-content");
  await expect(main.locator("#contact-topic").filter({ visible: true })).toHaveText(
    "Accessibility or participation"
  );
  await expect(main.getByText("Let’s start where you are.")).toHaveCount(0);
  await expect(main.locator("img").first()).toBeAttached();
  await expect(main.locator('a[href^="mailto:"]')).toBeVisible();

  await page.goto("/contact?retreat=not-an-event&topic=not-a-topic");
  await expect(main.locator("#contact-topic").filter({ visible: true })).toHaveText(
    "Choose a topic"
  );
});

test("a failed message keeps the answers, needs consent and uses a new security check", async ({
  page,
}) => {
  let sends = 0;
  await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
  await page.route("**/api/contact", (route) => {
    sends += 1;
    return route.fulfill({
      status: sends === 1 ? 500 : 200,
      contentType: "application/json",
      body: sends === 1 ? '{"message":"Please try again."}' : '{"ok":true,"id":"contact-1"}',
    });
  });
  await page.goto("/contact?topic=accessibility");
  const main = page.locator("#main-content");
  const send = main.getByRole("button", { name: "Send my message" });
  await main.getByLabel("Your name").fill("Taylor Jordan");
  await main.getByLabel("Email address").fill("taylor@example.com");
  await main.getByLabel("Your message").fill("Is there step-free access?");
  await expect(send).toBeDisabled();
  await main.getByLabel(/I consent to Shruti Turner/).check();
  await main.getByTestId("turnstile-bypass").evaluate((node) => node.setAttribute("data-old", ""));
  await send.click();
  await expect(main.getByRole("alert")).toHaveText("Please try again.");
  await expect(main.getByLabel("Your message")).toHaveValue("Is there step-free access?");
  await expect(main.getByTestId("turnstile-bypass")).not.toHaveAttribute("data-old");
  await send.click();
  await expect(main.getByRole("heading", { name: /Thank you for getting in touch/ })).toBeVisible();
  expect(sends).toBe(2);
});
