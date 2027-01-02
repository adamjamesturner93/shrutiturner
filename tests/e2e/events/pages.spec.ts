import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { connectionSlug, stirlingSlug } from "./seed";

// Public page copy, the Stirling booking panel and the phone action link, at fixed screen sizes.
const sizes = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];
test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "Sets its own screen sizes");
  await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
});

const main = (page: Page) => page.locator("#main-content").filter({ visible: true });
const action = (page: Page) => page.locator("[data-mobile-action]");
// Answer the consent banner first: it hides the action link.
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole("button", { name: "Reject analytics" }).click();
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include("#main-content")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((item) => `${item.id}: ${item.nodes[0].target}`)).toEqual([]);
}
const scrollTo = (page: Page, selector: string, offset = 0) =>
  page.evaluate(
    ([target, by]) => {
      const top = document.querySelector(target)!.getBoundingClientRect().top;
      window.scrollTo({ top: scrollY + top + by, behavior: "instant" });
    },
    [selector, offset] as const
  );
// The page returns to the top once it becomes interactive, so repeat until the link appears.
const revealAction = (page: Page, selector: string) =>
  expect(async () => {
    await scrollTo(page, selector, -100);
    await expect(action(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();

test("home, coaching and enquiry pages use the agreed words", async ({ page }) => {
  await open(page, "/");
  const card = main(page)
    .locator("article, a, div")
    .filter({ has: page.getByRole("heading", { name: "Personal Coaching", exact: true }) })
    .last();
  await expect(card).toContainText(
    "Perhaps you'd like to get stronger, prepare for a skiing holiday or finally make progress with something you've been working towards for a while. We'll work together online to figure out what will help you get there, taking into account your starting point, your circumstances and what you enjoy."
  );
  await expect(main(page)).toContainText("Explore personal coaching");

  await page.goto("/coaching");
  await expect(main(page)).toContainText(
    "You've booked a walking or skiing holiday and would quite like to enjoy the last day as much as the first."
  );
  const levels = page.locator("#support-levels");
  for (const text of [
    "All coaching takes place online and starts with a complimentary 30-minute consultation. There's no obligation to continue, and you don't need to have chosen an option before we chat.",
    "Every option includes a personalised training programme, a monthly 30-minute coaching call and direct feedback from me through Everfit.",
  ])
    await expect(levels.getByText(text, { exact: true })).toBeVisible();
  for (const price of ["£95/month", "£130/month", "£180/month"])
    await expect(levels).toContainText(price);
  await page.getByRole("button", { name: "Can I purchase coaching immediately?" }).click();
  await expect(main(page)).toContainText(
    "I'd like us to have a conversation first. It gives us both the opportunity to ask questions, explore what you're looking for and decide whether working together feels like a good fit."
  );
  await expect(main(page)).toContainText(
    "Your initial 30-minute consultation is complimentary, and there's no obligation to continue."
  );
  await accessible(page);

  await page.goto("/coaching/enquire");
  await expect(main(page)).toContainText(
    "Either is a perfectly good place to start. Your initial 30-minute consultation is complimentary, with no obligation to continue."
  );
});

test("event cards show the format, place, date and current starting price", async ({ page }) => {
  await open(page, "/retreats");
  const stirling = page.locator("article").filter({ hasText: "A Weekend to Unwind" });
  await expect(stirling).toContainText("Residential retreat");
  await expect(stirling).toContainText("Powis House");
  await expect(stirling).toContainText("June 2027");
  await expect(stirling).toContainText(/From\s*£425\s*per person/);
  const workshop = page.locator("article").filter({ hasText: "The Nature of Connection" });
  await expect(workshop).toContainText("Live online");
  await expect(workshop).toContainText("Online, from home");
  await expect(workshop).toContainText("February 2027");
  await expect(workshop).toContainText("£35 for one");
  await page.getByRole("button", { name: "What happens if I need to cancel?" }).click();
  await expect(main(page)).toContainText("or contact me if your circumstances change.");
  await accessible(page);
});

for (const size of sizes)
  test(`Stirling booking keeps every valid choice at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, `/retreats/${stirlingSlug}`);
    const booking = page.locator("#booking");
    await expect(booking.getByRole("heading", { name: "Book your place" })).toBeVisible();
    await expect(booking).toContainText("15:00 11th - 11:00 13th June 2027");
    await expect(booking).toContainText("Maximum 40 guests");
    await expect(booking.getByText("From £425 per person", { exact: true })).toBeVisible();
    await expect(booking.getByText(/25% deposit or pay in full/)).toBeVisible();
    // Each room's price appears once.
    await expect(booking.getByText("£550", { exact: true })).toHaveCount(1);
    await expect(booking.getByRole("button", { name: "Choose an available room" })).toBeDisabled();

    // Alone, in a shared room.
    await booking.getByRole("button", { name: /^Shared room · Shared bathroom · £425/ }).click();
    const totals = booking.locator("dl");
    await expect(totals).toContainText("Total£425");
    await expect(totals).toContainText("Due today£106.25");
    await expect(totals).toContainText("Remaining balance£318.75");
    await expect(totals).toContainText("Balance due8 March 2027");
    const book = booking.getByRole("link", { name: "Book your place" });
    await expect(book).toHaveAttribute("href", /room=shared-twin&guests=1$/);

    // Alone, in a private room.
    await booking.getByRole("button", { name: "Change room" }).click();
    await booking.getByRole("button", { name: /^Private room · Private bathroom · £550/ }).click();
    await expect(book).toHaveAttribute("href", /room=convertible-private&guests=1$/);

    // Together: no shared bed is offered, and the bed choice is needed before booking.
    await booking.getByRole("button", { name: "2 people", exact: true }).click();
    await expect(booking.getByRole("button", { name: /^Shared room/ })).toHaveCount(0);
    await booking.getByRole("button", { name: /^Private room · Private bathroom · £900/ }).click();
    await expect(book).toHaveCount(0);
    await booking.getByRole("button", { name: "Twin beds", exact: true }).click();
    await expect(totals).toContainText("Total£900");
    await expect(book).toHaveAttribute("href", /room=convertible-private&guests=2&beds=twin$/);
    await expect(booking.getByRole("link", { name: "Buy as a gift" })).toHaveAttribute(
      "href",
      /gift=1&beds=twin$/
    );

    await expect(
      booking.getByRole("link", { name: "View cancellation arrangements" })
    ).toHaveAttribute("href", "#cancellation");
    await expect(booking.getByRole("link", { name: "Ask me a question" })).toBeVisible();
    await expect(booking.getByRole("link", { name: "Ask me about accessibility" })).toHaveAttribute(
      "href",
      `/contact?retreat=${stirlingSlug}&topic=accessibility`
    );
    expect(await fits(page)).toBe(true);
    await accessible(page);
    await booking.screenshot({ path: test.info().outputPath("stirling.png") });
  });

test("Stirling copy has real line breaks, sentence case and even bullets", async ({ page }) => {
  await open(page, `/retreats/${stirlingSlug}`);
  const content = main(page);
  await expect(
    content.getByRole("heading", { name: "Accessibility and getting around" })
  ).toHaveCount(1);
  await expect(content.getByText("The movement space is on the ground floor.")).toHaveCount(1);
  await expect(content.getByText("Some bedrooms are reached by stairs.")).toHaveCount(1);
  await expect(content).not.toContainText("\\n");
  await expect(
    content.getByRole("heading", { name: "1:1 movement session with Shruti", exact: true })
  ).toHaveText("1:1 movement session with Shruti");
  await expect(content).toContainText("You'd like someone else to organise things.");
  await page.locator("#booking").getByRole("link", { name: "Ask me about accessibility" }).click();
  await expect(page.locator("#contact-topic").filter({ visible: true })).toHaveText(
    "Accessibility or participation"
  );
});

test("The Nature of Connection shows its pair saving once and keeps gifts", async ({ page }) => {
  await open(page, `/retreats/${connectionSlug}`);
  const content = main(page);
  const saving = content.getByText("Book together and save £10 each", { exact: true });
  await expect(saving).toHaveCount(1);
  await expect(page.locator("#booking").getByRole("group")).toContainText("save £10 each");
  await expect(content).toContainText("£35 for one | £50 for two");
  await expect(content).toContainText("Join on your own, with a friend");
  await expect(content).toContainText("Can we join from different households?");
  await expect(content).toContainText(
    "You’ll each need to complete your own registration before the workshop."
  );
  await expect(content).toContainText(
    "No, I won’t be recording the workshop. I’d like everyone to feel comfortable joining in, whether you fancy sharing your thoughts or you’d prefer to listen."
  );
  await expect(
    content.getByRole("link", { name: "Give one ticket as a gift · £35" })
  ).toHaveAttribute("href", /gift=1/);
});

const pages = [
  { path: "/coaching", label: "Enquire about coaching", href: "/coaching/enquire" },
  { path: `/retreats/${stirlingSlug}`, label: "View rooms & prices", href: "#booking" },
  { path: `/retreats/${connectionSlug}`, label: "Book your place", href: "#booking" },
];
for (const { path, label, href } of pages)
  for (const size of sizes)
    test(`${path}: phone action link at ${size.width}px`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(path);
      const bar = action(page);
      const link = bar.getByRole("link");
      const banner = page.locator("[data-cookie-consent-banner]");
      await expect(banner).toBeVisible();
      const quiet = path === "/coaching" ? "ol" : "#included";
      await scrollTo(page, quiet, -100);
      await expect(bar).toBeHidden();
      await page.getByRole("button", { name: "Reject analytics" }).click();
      await expect(banner).toHaveCount(0);
      if (size.width >= 1024) {
        await expect(bar).toBeHidden();
        return;
      }

      await revealAction(page, quiet);
      await expect(link).toHaveCount(1);
      await expect(link).toHaveText(label);
      await expect(link).toHaveAttribute("href", href);
      expect(await fits(page)).toBe(true);
      const box = (await link.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(24);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
      await accessible(page);
      await page.screenshot({ path: test.info().outputPath("action.png") });

      // Not over the hero's own button.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await expect(bar).toBeHidden();
      await scrollTo(page, quiet, -100);
      await expect(link).toBeVisible();

      // Not over an open menu.
      await page.getByRole("button", { name: "Open menu", exact: true }).click();
      await expect(bar).toBeHidden();
      await page.getByRole("button", { name: "Close menu", exact: true }).click();
      await expect(link).toBeVisible();

      // Not behind a dialog.
      const preferences = page.locator("footer").getByRole("button", {
        name: "Analytics preferences",
      });
      await preferences.evaluate((node) => (node as HTMLElement).click());
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(bar).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await revealAction(page, quiet);

      // Not while typing, when the on-screen keyboard is up.
      const field = page.locator("footer").getByLabel("Email address");
      await field.evaluate((node) => node.focus({ preventScroll: true }));
      await expect(bar).toBeHidden();
      await field.evaluate((node) => node.blur());
      await expect(link).toBeVisible();

      // Reaching it by keyboard keeps it there; following it leads to the destination.
      await link.focus();
      await page.keyboard.press("Enter");
      if (href.startsWith("#")) {
        await expect(page.locator(href)).toBeInViewport();
        await expect(page.locator(href)).toBeFocused();
      } else await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect(bar).toBeHidden();
    });

test("coaching: the action link steps aside for a matching button", async ({ page }) => {
  await page.setViewportSize(sizes[1]);
  await open(page, "/coaching");
  await revealAction(page, "ol");
  await scrollTo(page, '#support-levels a[href="/coaching/enquire"]', -300);
  await expect(action(page)).toBeHidden();
});

test("a focused control is never left underneath the action link", async ({ page }) => {
  await page.setViewportSize(sizes[0]);
  await open(page, `/retreats/${connectionSlug}`);
  await revealAction(page, "#included");
  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press("Tab");
    const covered = await page.evaluate(() => {
      const bar = document.querySelector("[data-mobile-action]")!.getBoundingClientRect();
      const active = document.activeElement!;
      const box = active.getBoundingClientRect();
      return (
        bar.height > 0 &&
        !active.closest("[data-mobile-action]") &&
        box.top >= bar.top &&
        box.top < innerHeight
      );
    });
    expect(covered).toBe(false);
  }
});
