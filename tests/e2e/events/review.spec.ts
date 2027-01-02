import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { connectionSlug, stirlingSlug } from "./seed";

// The website review of 31 December 2026: each test holds one of its acceptance checks.
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "desktop", "Sets its own screen sizes");
});

const main = (page: Page) => page.locator("#main-content").filter({ visible: true });
const footer = (page: Page) => page.locator("footer").last();
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
async function open(page: Page, path: string, { popup = false } = {}) {
  if (!popup) await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
  await page.goto(path);
  // By keyboard: on the narrowest screens the development server's own badge covers the button.
  await page.getByRole("button", { name: "Reject analytics" }).press("Enter");
}
async function accessible(page: Page, area: string) {
  const { violations } = await new AxeBuilder({ page })
    .include(area)
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((item) => `${item.id}: ${item.nodes[0].target}`)).toEqual([]);
}

test("Stirling: asks for beds, then keeps every price right", async ({ page }) => {
  await open(page, `/retreats/${stirlingSlug}`);
  const booking = page.locator("#booking");
  const totals = booking.locator("dl");
  await booking.getByRole("button", { name: "2 people", exact: true }).click();
  await booking.getByRole("button", { name: /^Private room · Private bathroom · £900/ }).click();
  await expect(
    booking.getByText("Choose a king bed or twin beds to see your total.")
  ).toBeVisible();
  await expect(booking.getByRole("button", { name: "Choose your beds" })).toBeDisabled();
  await expect(totals).toHaveCount(0);

  for (const [bed, value] of [
    ["King bed", "double"],
    ["Twin beds", "twin"],
  ]) {
    await booking.getByRole("button", { name: bed, exact: true }).click();
    await expect(totals).toContainText("Total£900");
    await expect(totals).toContainText("Due today£225");
    await expect(totals).toContainText("Remaining balance£675");
    await expect(booking.getByRole("link", { name: "Book your place" })).toHaveAttribute(
      "href",
      new RegExp(`beds=${value}$`)
    );
  }
  await booking.getByRole("button", { name: "Change room" }).click();
  await booking.getByRole("button", { name: "1 person", exact: true }).click();
  await expect(booking.getByText("Choose a king bed or twin beds")).toHaveCount(0);
  await expect(booking.getByRole("button", { name: "Choose an available room" })).toBeDisabled();
  await booking.getByRole("button", { name: /^Private room · Private bathroom · £550/ }).click();
  await expect(totals).toContainText("Total£550");
});

test("Stirling checkout: an extra session is added to both payments", async ({ page }) => {
  await open(
    page,
    `/retreats/${stirlingSlug}/checkout?room=convertible-private&guests=2&beds=twin`
  );
  const form = page.locator("#main-content form");
  await expect(form).toContainText(
    "pay the remaining balance by 11:59pm UK time on 8 March 2027. Start a deposit payment before 11:29pm that evening."
  );
  await expect(page.getByRole("button", { name: /^Continue to payment · £225/ })).toBeVisible();
  await page.locator("summary").filter({ hasText: "Optional extras" }).click();
  await page.getByRole("button", { name: "Add one 1:1 Movement Session with Shruti" }).click();
  // Extras are paid today, so the balance stays the same.
  await expect(page.getByRole("button", { name: /^Continue to payment · £285/ })).toBeVisible();
  await expect(main(page)).toContainText("£960");
  await expect(main(page)).toContainText("£675");
});

const menuItems = [
  ["A Weekend to Unwind, Move & Rest with Shruti", "Residential retreat"],
  ["The Nature of Connection", "Online workshop"],
].map(([title, format], index) => ({
  slug: `event-${index}`,
  title,
  imageUrl: "/images/shruti-coaching.jpeg",
  imageAlt: "Shruti outdoors",
  location: "Stirling",
  date: "11 Jun 2027",
  format,
  status: "Places available",
}));

for (const width of [1024, 1100, 1280, 1366, 1440])
  test(`the event menu stays on screen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/retreats/navigation", async (route) => {
      await answered;
      await route.fulfill({ json: { items: menuItems } });
    });
    await open(page, "/about");
    const trigger = page.locator("header summary").filter({ visible: true });
    const panel = page.locator("header details[open] > div");
    const inside = async () => {
      const box = (await panel.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.width).toBeGreaterThan(300);
    };
    await expect(async () => {
      await trigger.click();
      await expect(panel).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await inside();
    answer();
    await expect(panel.getByText("The Nature of Connection", { exact: true })).toBeVisible();
    await inside();
    expect(await fits(page)).toBe(true);
    await accessible(page, "header");
    await page.screenshot({ path: test.info().outputPath(`menu-${width}.png`) });
    await page.keyboard.press("Tab");
    expect(await panel.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

for (const width of [320, 390])
  test(`Escape closes the phone menu one step at a time at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route("**/api/retreats/navigation", (route) =>
      route.fulfill({ json: { items: menuItems } })
    );
    await open(page, "/about");
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    const trigger = page.locator("header summary").filter({ visible: true });
    await trigger.click();
    await expect(page.locator("header details[open]")).toContainText("The Nature of Connection");
    expect(await fits(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator("header details[open]")).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Escape");
    const button = page.getByRole("button", { name: "Open menu", exact: true });
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-expanded", "false");
  });

test.describe("blog pages", () => {
  const results = (page: Page) => main(page).getByRole("heading", { name: "More from the blog" });
  const links = (page: Page) =>
    main(page)
      .locator("article h2 a, article h3 a")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")!));
  const onPage = (page: Page, number: number, of = 3) =>
    expect(main(page).getByText(`Page ${number} of ${of}`, { exact: true })).toBeVisible();
  const next = (page: Page) => page.getByRole("button", { name: "Next", exact: true });

  test("Next and Previous move to the results and reach all 14 articles", async ({ page }) => {
    await open(page, "/blog");
    await onPage(page, 1);
    await expect(results(page)).not.toBeFocused();
    const seen = new Set<string>();
    for (const number of [1, 2, 3]) {
      await onPage(page, number);
      const shown = await results(page).evaluate((heading) =>
        [...heading.closest("section")!.querySelectorAll("article h3 a")].map((node) =>
          node.getAttribute("href")
        )
      );
      for (const href of shown) seen.add(href!);
      if (number === 3) break;
      await next(page).click();
      await expect(page).toHaveURL(new RegExp(`/blog\\?page=${number + 1}$`));
      await expect(results(page)).toBeFocused();
      const top = (await results(page).boundingBox())!.y;
      const header = (await page.locator("header").first().boundingBox())!;
      expect(top).toBeGreaterThanOrEqual(header.y + header.height);
      expect(top).toBeLessThan(400);
    }
    await expect(next(page)).toBeDisabled();
    for (const href of await links(page)) seen.add(href);
    expect(seen.size).toBe(14);
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await onPage(page, 2);
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(page).toHaveURL(/\/blog$/);
    await onPage(page, 1);
  });

  test("Back, reload and a shared link return to the same page and order", async ({ page }) => {
    await open(page, "/blog?sort=oldest&page=2");
    await onPage(page, 2);
    await expect(page.getByRole("combobox", { name: "Sort blog posts by" })).toContainText(
      /oldest/i
    );
    const shown = await links(page);
    await page.reload();
    await onPage(page, 2);
    expect(await links(page)).toEqual(shown);
    await main(page).locator("article h3 a").first().click();
    await expect(page).toHaveURL(/\/blog\/[\w-]+$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/blog\?sort=oldest&page=2$/);
    await onPage(page, 2);
    expect(await links(page)).toEqual(shown);

    // Changing a filter starts again at the first page and keeps the order.
    await page.getByRole("button", { name: "fitness", exact: true }).click();
    await expect(page).toHaveURL(/\/blog\?sort=oldest&pillar=fitness$/);
  });

  test("unusual addresses, one result and differently typed topics are all handled", async ({
    page,
  }) => {
    await open(page, "/blog?page=banana");
    await onPage(page, 1);
    await page.goto("/blog?page=99");
    await onPage(page, 3);

    for (const tag of ["Fitness%20Tips", "fitness%20tips"]) {
      await page.goto(`/blog?tag=${tag}`);
      await expect(page.getByRole("button", { name: /^fitness tips$/i })).toHaveCount(1);
      await expect(main(page).locator("article")).toHaveCount(3);
    }
    // One article, which has no reading time.
    await page.goto("/blog?tag=One-off%20topic");
    await expect(main(page).locator("article")).toHaveCount(1);
    await expect(next(page)).toHaveCount(0);
    const byline = main(page).locator("article").getByText("·");
    await expect(byline).toHaveCount(1);
    await accessible(page, "#main-content");
  });
});

test.describe("The Nature of Connection", () => {
  const when = "Sunday 14 February 2027 · 9.30 am–12.30 pm UK time";
  const cancellation =
    "Cancel before 9.30 am UK time on 31 January 2027 for a refund less £10 per booking.";

  test("gives the same date and cancellation terms from listing to checkout", async ({ page }) => {
    await open(page, "/retreats");
    const card = page.locator("article").filter({ hasText: "The Nature of Connection" });
    for (const part of when.split(" · ")) await expect(card).toContainText(part);
    await page.goto(`/retreats/${connectionSlug}`);
    await expect(page.locator("#booking")).toContainText(when);
    await expect(main(page)).toContainText(cancellation);
    await expect(main(page)).toContainText("Your morning");
    await page.screenshot({ path: test.info().outputPath("workshop.png"), fullPage: true });
    await expect(main(page)).not.toContainText("Your time away");
    await page.goto(`/retreats/${connectionSlug}/checkout?guests=1`);
    await expect(main(page)).toContainText(when);
    await expect(page.locator("#main-content form")).toContainText(cancellation);
    await expect(
      main(page).getByRole("link", { name: "Sign in to fill in your details" })
    ).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("checkout.png"), fullPage: true });
    await accessible(page, "#main-content");
  });

  test("switches between one ticket, a pair and a gift at the right price", async ({ page }) => {
    await open(page, `/retreats/${connectionSlug}`);
    await page.getByRole("link", { name: "Give one ticket as a gift · £35" }).first().click();
    await expect(page).toHaveURL(/gift=1/);
    const pay = (price: string) =>
      expect(
        page.getByRole("button", { name: new RegExp(`^Continue to (gift )?payment · ${price}$`) })
      ).toBeVisible();
    await pay("£35");
    await expect(page.locator("#main-content form")).not.toContainText(cancellation);
    for (const [guests, price] of [
      [1, "£35"],
      [2, "£50"],
    ] as const) {
      // Links on the site always name the ticket type as well as the number of people.
      await page.goto(`/retreats/${connectionSlug}/checkout?room=standard&guests=${guests}`);
      await pay(price);
    }
  });
});

test.describe("newsletter", () => {
  const popup = (page: Page) => page.getByRole("dialog");
  const dismissed = (page: Page) =>
    page.evaluate(() => sessionStorage.getItem("newsletter_shown") !== null);

  test("the pop-up waits while a menu is open, by time or by scrolling", async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/about", { popup: true });
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight * 0.7, behavior: "instant" })
    );
    await page.clock.runFor(61_000);
    await expect(popup(page)).toHaveCount(0);
    expect(await dismissed(page)).toBe(false);
    await page.getByRole("button", { name: "Close menu", exact: true }).click();
    await page.clock.runFor(11_000);
    await expect(popup(page)).toBeVisible();
  });

  test("the pop-up waits for someone part-way through the footer form", async ({ page }) => {
    await page.clock.install();
    await open(page, "/about", { popup: true });
    const email = footer(page).getByPlaceholder("Your email address");
    await email.fill("reader@example.com");
    await email.blur();
    await page.clock.runFor(61_000);
    await expect(popup(page)).toHaveCount(0);
    expect(await dismissed(page)).toBe(false);
    await email.fill("");
    await email.blur();
    await page.clock.runFor(11_000);
    await expect(popup(page)).toBeVisible();
  });

  test("the pop-up leaves later blog pages alone, and still appears on the first", async ({
    page,
  }) => {
    await page.clock.install();
    await open(page, "/blog?page=2", { popup: true });
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight * 0.7, behavior: "instant" })
    );
    await page.clock.runFor(61_000);
    await expect(popup(page)).toHaveCount(0);
    expect(await dismissed(page)).toBe(false);
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(page).toHaveURL(/\/blog$/);
    await expect(popup(page)).toHaveCount(0);
    await page.clock.runFor(61_000);
    await expect(popup(page)).toBeVisible();
  });

  test("a lost connection keeps what was typed and allows another try", async ({ page }) => {
    await open(page, "/about");
    let tries = 0;
    let sent: unknown;
    await page.route("**/api/newsletter/subscribe", (route) => {
      if (!tries++) return route.abort("internetdisconnected");
      sent = route.request().postDataJSON();
      return route.fulfill({ json: { ok: true, state: "pending" } });
    });
    const form = footer(page).locator("form");
    await form.getByPlaceholder("Your email address").fill("reader@example.com");
    await form.getByRole("checkbox").check();
    const submit = form.getByRole("button", { name: "Join my newsletter" });
    await submit.click();
    await footer(page).screenshot({ path: test.info().outputPath("footer-error.png") });
    await expect(footer(page).getByRole("alert")).toHaveText(
      "We couldn’t connect. Check your internet connection and try again."
    );
    await expect(form.getByPlaceholder("Your email address")).toHaveValue("reader@example.com");
    await expect(form.getByRole("checkbox")).toBeChecked();
    await accessible(page, "footer");
    await submit.click();
    await expect(footer(page)).toContainText("Just one more step!");
    expect(sent).toMatchObject({ email: "reader@example.com", source: "footer" });
  });

  test("the legal links stay compact until the wide footer", async ({ page }) => {
    await open(page, "/about");
    const legal = footer(page).getByRole("navigation", { name: "Legal" });
    for (const width of [639, 640, 768, 1023, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      const height = (await legal.boundingBox())!.height;
      if (width < 1024) expect(height).toBeLessThan(100);
      else expect(height).toBeGreaterThan(150);
      expect(await fits(page)).toBe(true);
      await footer(page).screenshot({ path: test.info().outputPath(`footer-${width}.png`) });
    }
  });
});
