import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("retired personal programme page redirects to the support levels", async ({ page }) => {
  const response = await page.request.get("/coaching/personal-programme", { maxRedirects: 0 });
  expect(response.status()).toBe(301);
  expect(response.headers().location).toContain("/coaching#support-levels");
});

test("coaching page presents three coaching options after the human process", async ({
  page,
}, testInfo) => {
  await page.goto("/coaching");

  const main = page.locator("#main-content");
  const hero = main.locator("section").first();
  await expect(
    main.getByRole("heading", { name: /Let's find out what you're capable of/i })
  ).toBeVisible();
  await expect(hero).not.toContainText("Everfit");
  await expect(hero.getByRole("link", { name: "Enquire about coaching" })).toHaveAttribute(
    "href",
    "/coaching/enquire"
  );
  await expect(hero.getByRole("link", { name: "Explore coaching options" })).toHaveAttribute(
    "href",
    "#support-levels"
  );
  await expect(
    main.getByRole("heading", {
      name: "What would you like to work towards?",
    })
  ).toBeVisible();
  for (const heading of [
    "Enjoying the adventure",
    "Getting stronger",
    "Getting back to it",
    "Looking after your future self",
  ]) {
    await expect(main.getByRole("heading", { name: heading })).toBeVisible();
  }
  await expect(main.getByRole("heading", { name: "Working together" })).toBeVisible();
  await expect(
    main.getByText("We'll see how you get on.", {
      exact: true,
    })
  ).toBeVisible();
  await expect(
    main.getByText(
      "We'll spend 30 minutes talking about what you'd like to achieve, what you're currently doing, what you enjoy and anything else that might influence your training.",
      { exact: true }
    )
  ).toBeVisible();
  await expect(
    main.getByText("You'll be working with me. The app just helps us keep everything organised.", {
      exact: true,
    })
  ).toBeVisible();
  const coachingVideoButton = main.getByRole("button", {
    name: "Play video explaining how coaching works",
  });
  await expect(coachingVideoButton).toHaveAttribute("data-youtube-id", "aJdsV7oZMdQ");

  await expect(main.getByRole("heading", { name: "Monthly Coaching" })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Weekly Coaching" })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Responsive Coaching" })).toBeVisible();
  await expect(main.getByText("Monthly review & coaching", { exact: true })).toBeVisible();
  await expect(main.getByText("Weekly review & coaching", { exact: true })).toBeVisible();
  await expect(main.getByText("Responsive, collaborative coaching", { exact: true })).toBeVisible();
  await expect(main.getByText("£95/month")).toBeVisible();
  await expect(main.getByText("£130/month")).toBeVisible();
  await expect(main.getByText("£180/month")).toBeVisible();
  await expect(main.getByText("Closer support", { exact: true })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "See full details" })).toHaveCount(0);
  const weeklyCard = main
    .getByRole("heading", { name: "Weekly Coaching" })
    .locator("xpath=ancestor::article");
  expect(await weeklyCard.locator("ul li span").allTextContents()).toEqual([
    "Weekly programme review and updates.",
    "Exercise comments for questions or feedback between reviews.",
    "Nutrition guidance.",
  ]);
  const oneToOneCard = main
    .getByRole("heading", { name: "Responsive Coaching" })
    .locator("xpath=ancestor::article");
  expect(await oneToOneCard.locator("ul li span").allTextContents()).toEqual([
    "Reactive programme adjustments as your needs change.",
    "Ongoing direct messaging through Everfit, typically answered within 24 hours.",
    "Nutrition guidance.",
    "More collaborative planning and adaptation.",
  ]);
  await expect(main.getByText("Included in every plan", { exact: true })).toBeVisible();
  await expect(
    main.getByRole("heading", {
      name: "Whichever option you choose, you'll work directly with me.",
    })
  ).toBeVisible();
  for (const foundation of [
    "A personalised training programme.",
    "A 30-minute coaching call each month.",
    "Exercise demonstrations, guidance and alternatives.",
    "Feedback and check-ins through Everfit.",
    "Programme reviews and progressions.",
    "Opportunities to ask questions and understand your training.",
  ]) {
    await expect(main.getByText(foundation, { exact: true }).last()).toBeVisible();
  }
  await expect(main.getByRole("link", { name: "Enquire" }).first()).toHaveAttribute(
    "href",
    "/coaching/enquire"
  );

  const accessibilityResults = await new AxeBuilder({ page })
    .include("#main-content")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibilityResults.violations).toEqual([]);

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("coaching.png"), fullPage: true });
  await coachingVideoButton.click();
  await expect(main.getByTitle("How coaching works with Shruti Turner")).toHaveAttribute(
    "src",
    "https://www.youtube-nocookie.com/embed/aJdsV7oZMdQ?autoplay=1"
  );
});

test("legacy coaching application redirects to the live enquiry form", async ({ page }) => {
  let enquiryRequests = 0;
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.turnstile = { render: (container, options) => { options.callback('test-token'); return 'test-widget'; }, remove: () => {}, reset: () => {} };",
    })
  );

  await page.route("**/api/coaching/enquiries", async (route) => {
    const answers = route.request().postDataJSON();
    expect(answers).toMatchObject({
      support: "Building strength",
      context: "",
      referral: "",
      consent: true,
    });
    expect(answers).not.toHaveProperty("outcome");
    enquiryRequests += 1;
    await route.fulfill({
      status: enquiryRequests === 1 ? 500 : 200,
      contentType: "application/json",
      body: enquiryRequests === 1 ? '{"message":"Please try again."}' : '{"ok":true}',
    });
  });

  const redirectResponse = await page.request.get("/coaching/apply?offer=one_to_one_coaching", {
    maxRedirects: 0,
  });
  expect(redirectResponse.status()).toBe(301);
  const redirectLocation = new URL(redirectResponse.headers().location);
  expect(redirectLocation.pathname).toBe("/coaching/enquire");
  expect(redirectLocation.search).toBe("");

  await page.goto("/coaching/apply?offer=one_to_one_coaching");

  await expect(page).toHaveURL(/\/coaching\/enquire$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex,\s*follow/i
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://shrutiturner.co.uk/coaching/enquire"
  );
  await expect(
    page.getByRole("heading", { name: "What would you love to be able to do?" })
  ).toBeVisible();
  await expect(
    page.getByText("Tell me a little about yourself below. A few sentences are absolutely fine.", {
      exact: true,
    })
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "What happens next" })).toBeVisible();
  await expect(
    page.getByText("I'll personally get back to you within two working days.", { exact: true })
  ).toBeVisible();
  await expect(page.getByLabel("Name *")).toBeEnabled();
  await expect(page.getByLabel("Email address *")).toBeEnabled();
  await expect(
    page.getByLabel("What would you like to achieve or get some help with? *")
  ).toBeEnabled();
  await expect(
    page.getByLabel("What does movement or training look like for you at the moment?")
  ).toBeEnabled();
  await expect(
    page.getByLabel(
      "Is there anything about your health, body or circumstances you'd like me to know?"
    )
  ).toBeEnabled();
  await expect(page.locator("#enquiry-outcome")).toHaveCount(0);
  await expect(page.getByLabel("Anything else you'd like to tell me?")).toBeEnabled();
  await expect(page.getByLabel("How did you hear about me?")).toBeEnabled();
  await expect(page.getByLabel("How did you hear about me?")).not.toHaveAttribute("required", "");
  await page.getByLabel("Name *").fill("Taylor Example");
  await page.getByLabel("Email address *").fill("taylor@example.com");
  await page
    .getByLabel("What would you like to achieve or get some help with? *")
    .fill("Building strength");
  await expect(page.locator("#enquiry-context")).not.toHaveAttribute("required", "");
  await expect(page.locator("#enquiry-support")).toHaveAttribute("required", "");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send my enquiry" }).click();
  await expect(page.locator("#enquiry-form").getByRole("alert")).toContainText("Please try again.");
  await expect(page.getByLabel("Name *")).toHaveValue("Taylor Example");
  await page.getByRole("button", { name: "Send my enquiry" }).click();
  await expect(page.locator("#enquiry-form").getByRole("status")).toHaveText(
    "Thank you for getting in touch. I'm looking forward to hearing more about what you'd like to achieve. I'll be in touch within two working days."
  );
  await expect(page.getByText(/1:1 Agreement/i)).toHaveCount(0);
  expect(enquiryRequests).toBe(2);

  const accessibilityResults = await new AxeBuilder({ page })
    .include("#main-content")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibilityResults.violations).toEqual([]);
});

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
])
  test(`coaching enquiry needs consent and can be retried after a failure (${viewport.width}px)`, async ({
    page,
  }) => {
    const sent: Array<{ consent: boolean; support: string }> = [];
    await page.setViewportSize(viewport);
    await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
    await page.route("**/api/coaching/enquiries", async (route) => {
      sent.push(route.request().postDataJSON());
      const failed = sent.length === 1;
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.fulfill({
        status: failed ? 500 : 200,
        contentType: "application/json",
        body: failed ? '{"message":"Please try again."}' : '{"ok":true,"id":"enquiry-1"}',
      });
    });
    await page.goto("/coaching/enquire");
    const form = page.locator("#enquiry-form");
    const send = form.getByRole("button", { name: "Send my enquiry" });
    await form.getByLabel("Name *").fill("Taylor Jordan");
    await form.getByLabel("Email address *").fill("taylor@example.com");
    await form.getByLabel(/What would you like to achieve/).fill("Climb the stairs easily");
    await expect(send).toBeDisabled();
    await expect(() => form.getByRole("checkbox").check({ timeout: 2_000 })).toPass();
    await send.dblclick();
    await expect(form.getByRole("alert")).toHaveText("Please try again.");
    expect(sent).toHaveLength(1);
    await expect(form.getByLabel(/What would you like to achieve/)).toHaveValue(
      "Climb the stairs easily"
    );
    await send.click();
    await expect(form.getByRole("status")).toContainText("Thank you for getting in touch.");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ consent: true, support: "Climb the stairs easily" });
  });
