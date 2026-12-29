import { expect, test, type Page } from "@playwright/test";
import { origin } from "../../../playwright.production.config";
import { connectionSlug, stirlingSlug } from "../events/seed";

const site = "https://shrutiturner.co.uk";
type Event = { name: string; params: Record<string, unknown> };

/** Opens the built site at its real address. Nothing leaves this computer. */
async function visit(page: Page, path: string, api: Record<string, () => object> = {}) {
  const events: Event[] = [];
  const cloudflare: string[] = [];
  await page.exposeFunction("recordEvent", (name: string, params: Event["params"]) => {
    events.push({ name, params });
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "www.googletagmanager.com")
      return route.fulfill({
        contentType: "text/javascript",
        body: "window.gtag=function(){var a=arguments;if(a[0]==='event')parent.recordEvent(a[1],a[2])};",
      });
    if (url.hostname === "challenges.cloudflare.com") {
      cloudflare.push(url.href);
      return route.fulfill({
        contentType: "text/javascript",
        body: "window.turnstile={render:function(e,o){setTimeout(function(){o.callback('token')},0);return 'id'},remove:function(){},reset:function(){}};",
      });
    }
    if (url.origin !== site) return route.abort();
    const reply = api[url.pathname];
    if (reply && route.request().method() === "POST") return route.fulfill(reply());
    const response = await route
      .fetch({ url: `${origin}${url.pathname}${url.search}`, maxRedirects: 0 })
      .catch(() => null);
    // The page may have moved on while this was being fetched.
    await (response ? route.fulfill({ response }) : route.abort()).catch(() => {});
  });
  await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
  await page.goto(path);
  // A streamed page briefly holds its content twice. It has settled once the page is interactive.
  await expect(page.locator("[data-cookie-consent-banner]")).toBeVisible();
  await expect(page.locator('div[hidden][id^="S:"]')).toHaveCount(0);
  await expect(page.locator("main h1")).toHaveCount(1);
  return {
    cloudflare,
    named: (name: string) => events.filter((event) => event.name === name),
    all: () => JSON.stringify(events),
  };
}
const accept = async (page: Page) => {
  await page.getByRole("button", { name: "Accept analytics" }).click();
  await expect(page.locator('iframe[title="Analytics"]')).toHaveCount(1);
};
const reply = (status: number, json: object) => () => ({ status, json });

const pages = [
  [
    "/",
    "Online Personal Training, Strength Coaching & Yoga | Shruti Turner",
    "Whether you'd like to get stronger, get back to exercise or enjoy a walking holiday, explore online coaching, yoga workshops and retreats with Shruti Turner.",
  ],
  [
    "/coaching",
    "Online Personal Training & Strength Coaching | Shruti Turner",
    "Tell me what you'd love to be able to do. We'll build a training programme around your goals, the time you have and the kind of support you'd find useful.",
  ],
  [
    "/about",
    "About Shruti Turner | Strength Coach & Yoga Teacher",
    "Find out how my PhD in Rehabilitation, teaching yoga and living with inflammatory arthritis have shaped the way I coach.",
  ],
  [
    "/retreats",
    "Yoga Retreats in Scotland & Online Workshops | Shruti Turner",
    "Join me for a weekend near Stirling or an online workshop from home. See what's coming up, what we'll do together and how much it costs.",
  ],
  [
    "/blog",
    "Strength Training, Exercise & Yoga Blog | Shruti Turner",
    "How do you know when to do a little more? I write about getting stronger, trying new things and adapting your training when life gets in the way.",
  ],
];
for (const [path, title, description] of pages)
  test(`${path} has its approved search and sharing details`, async ({ page, request }) => {
    const headers = (await request.get(`${origin}${path}`)).headers();
    expect(headers["x-robots-tag"]).toBeUndefined();
    await visit(page, path);
    await expect(page).toHaveTitle(title);
    const content = (selector: string) => page.locator(selector).first().getAttribute("content");
    for (const name of [
      'name="description"',
      'property="og:description"',
      'name="twitter:description"',
    ])
      expect(await content(`meta[${name}]`)).toBe(description);
    for (const name of ['property="og:title"', 'name="twitter:title"'])
      expect(await content(`meta[${name}]`)).toBe(title);
    expect(await content('meta[name="robots"]')).toBe("index, follow");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${site}${path === "/" ? "" : path}`
    );
  });

test("private and transactional pages stay out of search", async ({ request }) => {
  for (const path of [
    "/login",
    "/signup",
    "/unsubscribe",
    `/retreats/${stirlingSlug}/checkout`,
    "/retreats/checkout/success",
    "/gift/redeem/example",
    "/r/example",
    "/dashboard",
    "/admin",
  ])
    expect(
      (await request.get(`${origin}${path}`, { maxRedirects: 0 })).headers()["x-robots-tag"],
      path
    ).toContain("noindex");
  const sitemap = await (await request.get(`${origin}/sitemap.xml`)).text();
  expect(sitemap).toContain(`${site}/retreats/${stirlingSlug}<`);
  expect(sitemap).toContain(`${site}/retreats/${connectionSlug}<`);
  const locations = [...sitemap.matchAll(/<loc>([^<]+)/g)].map(([, url]) => url);
  const hidden =
    /co\.uk\/(?:dashboard|admin|login|signup|unsubscribe|gift|programmes|coaching\/enquire)|checkout|balance|\?/;
  expect(locations.filter((url) => hidden.test(url))).toEqual([]);
});

test("pages arrive with their heading and content before any script runs", async ({ request }) => {
  for (const path of [
    ...pages.map(([path]) => path),
    "/blog/strength-training-chronic-illness",
    "/subscribe",
    `/retreats/${stirlingSlug}`,
    `/retreats/${connectionSlug}`,
  ]) {
    const html = await (await request.get(`${origin}${path}`)).text();
    expect(html.match(/<h1[\s>]/g) || [], path).toHaveLength(1);
    expect(
      html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, "").length
    ).toBeGreaterThan(2000);
  }
});

test("event structured data matches the visible event", async ({ page }) => {
  await visit(page, `/retreats/${stirlingSlug}`);
  await expect(page.locator("#booking")).toBeVisible();
  const schemas = (await page.locator('script[type="application/ld+json"]').allTextContents()).map(
    (text) => JSON.parse(text)
  );
  const event = schemas.find((item) => item["@type"] === "Event");
  expect(event.name).toBe(await page.locator("main h1").innerText());
  const price = Number(event.offers.price);
  await expect(page.locator("#booking")).toContainText(`£${price}`);
  expect(event.offers.priceCurrency).toBe("GBP");
});

test("article structured data matches the article", async ({ page }) => {
  await visit(page, "/blog/strength-training-chronic-illness");
  const schemas = (await page.locator('script[type="application/ld+json"]').allTextContents()).map(
    (text) => JSON.parse(text)
  );
  const articles = schemas.filter((item) => item["@type"] === "Article");
  expect(articles).toHaveLength(1);
  expect(articles[0].headline).toBe(await page.locator("main h1").innerText());
  expect(articles[0].author.name).toBe("Shruti Turner");
  expect(schemas.filter((item) => item["@type"] === "BreadcrumbList")).toHaveLength(1);
});

test("the security check loads only when a form is near", async ({ page }) => {
  const visitLog = await visit(page, "/about");
  await page.waitForLoadState("load");
  expect(visitLog.cloudflare).toHaveLength(0);
  await page.locator("footer form").scrollIntoViewIfNeeded();
  await expect.poll(() => visitLog.cloudflare.length).toBe(1);
});

test("coaching: a poster scan is followed to one enquiry, through a failed try", async ({
  page,
}) => {
  let tries = 0;
  const log = await visit(
    page,
    "/coaching?utm_source=poster&utm_medium=qr&utm_campaign=coaching&email=private%40example.com",
    {
      "/api/coaching/enquiries": () =>
        tries++ ? { status: 200, json: { ok: true, id: "private-id" } } : { status: 500, json: {} },
    }
  );
  await accept(page);
  await page.locator('main a[href="/coaching/enquire"]').first().click();
  await expect(page).toHaveURL(`${site}/coaching/enquire`);
  await expect.poll(() => log.named("coaching_cta_click").length).toBe(1);
  await page.locator("#enquiry-name").fill("Private Person");
  await page.locator("#enquiry-email").fill("private@example.com");
  for (const field of await page.locator("#enquiry-form textarea[required]").all())
    if (!(await field.inputValue())) await field.fill("private detail");
  await expect.poll(() => log.named("coaching_enquiry_start").length).toBe(1);
  const form = page.locator("#enquiry-form form");
  await form.getByRole("checkbox").last().check();
  const send = form.locator('button[type="submit"]');
  await send.click();
  await expect(form.getByRole("alert").last()).toBeVisible();
  expect(log.named("generate_lead")).toHaveLength(0);
  await send.click();
  await expect.poll(() => log.named("generate_lead").length).toBe(1);
  expect(log.named("coaching_enquiry_start")).toHaveLength(1);
  expect(log.named("generate_lead")[0].params).toMatchObject({
    campaign_source: "poster",
    campaign_medium: "qr",
    campaign_name: "coaching",
  });
  expect(log.all()).not.toMatch(/private|utm_/i);
});

test("contact: one start and one success, without the topic or message", async ({ page }) => {
  let tries = 0;
  const log = await visit(page, "/contact?topic=accessibility", {
    "/api/contact": () =>
      tries++ ? { status: 200, json: { ok: true } } : { status: 500, json: {} },
  });
  await accept(page);
  await page.locator("#contact-name").fill("Private Person");
  await page.locator("#contact-email").fill("private@example.com");
  await page.locator("#contact-message").fill("private health detail");
  const form = page.locator("form").filter({ has: page.locator("#contact-name") });
  await form.getByRole("checkbox").check();
  const send = form.locator('button[type="submit"]');
  await send.click();
  await expect(form.getByRole("alert").last()).toBeVisible();
  expect(log.named("contact_submit_success")).toHaveLength(0);
  await send.click();
  await expect.poll(() => log.named("contact_submit_success").length).toBe(1);
  expect(log.named("contact_start")).toHaveLength(1);
  expect(log.all()).not.toMatch(/private|accessib|health/i);
});

test("newsletter: only an accepted form counts, and nothing after consent is withdrawn", async ({
  page,
}) => {
  const answers = [
    reply(500, {}),
    reply(200, { state: "subscribed" }),
    reply(200, { state: "pending" }),
  ];
  const log = await visit(page, "/subscribe", {
    "/api/newsletter/subscribe": () => answers.shift()!(),
  });
  await accept(page);
  const submit = async () => {
    const form = page.locator("#newsletter-signup form");
    await form.locator('input[type="email"]').fill("private@example.com");
    const name = page.locator("#subscribe-first-name");
    if (await name.count()) await name.fill("Private");
    await form.getByRole("checkbox").check();
    await form.locator('button[type="submit"]').click();
  };
  await submit();
  await expect.poll(() => answers.length).toBe(2);
  await submit();
  await expect.poll(() => answers.length).toBe(1);
  await expect(page.locator("#subscribe-first-name")).toHaveCount(0);
  expect(log.named("newsletter_submit")).toHaveLength(0);
  await page.reload();
  await expect(page.locator('iframe[title="Analytics"]')).toHaveCount(1);
  await expect(page.locator("main h1")).toHaveCount(1);
  await expect.poll(() => log.named("page_view").length).toBe(2);
  await submit();
  await expect.poll(() => log.named("newsletter_submit").length).toBe(1);
  expect(log.named("sign_up")).toHaveLength(0);
  expect(log.all()).not.toMatch(/private/i);
  await page.getByRole("button", { name: "Analytics preferences" }).click();
  await page.getByLabel("Allow Google Analytics").uncheck();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.locator('iframe[title="Analytics"]')).toHaveCount(0);
});

test("workshop: ticket choice keeps the campaign through to checkout", async ({ page }) => {
  const log = await visit(
    page,
    `/retreats/${connectionSlug}?utm_source=threads&utm_medium=social&utm_campaign=nature-of-connection-2027`
  );
  await accept(page);
  await page
    .locator("#booking")
    .getByRole("radio", { name: /Two tickets/ })
    .check();
  await expect.poll(() => log.named("workshop_ticket_selected").length).toBe(1);
  expect(log.named("workshop_ticket_selected")[0].params).toMatchObject({
    event_id: connectionSlug,
    ticket_type: "pair",
  });
  await page.locator('#booking a[href*="/checkout"]').first().click();
  await expect(page).toHaveURL(new RegExp(`/retreats/${connectionSlug}/checkout`));
  expect(page.url()).not.toContain("utm_");
  await page.getByRole("radio", { name: /One ticket/ }).check();
  await expect.poll(() => log.named("workshop_ticket_selected").length).toBe(2);
  for (const event of log.named("workshop_ticket_selected"))
    expect(event.params).toMatchObject({
      campaign_source: "threads",
      campaign_medium: "social",
      campaign_name: "nature-of-connection-2027",
    });
});
