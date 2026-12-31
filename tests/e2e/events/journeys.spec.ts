import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { encode } from "next-auth/jwt";
import { connectionSlug, lastPairSlug, scratchDb, stirlingSlug } from "./seed";

const db = scratchDb();
const deadline = new Date("2027-03-08T23:59:59.999Z");
const sentence =
  "Your 25% accommodation deposit is refundable up to and including 8 March 2027, which is also when your remaining balance is due.";
let count = 0;
const newEmail = (name: string) =>
  `${name}-${test.info().project.name}-${Date.now()}-${++count}@events.example.test`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"));
});
test.afterAll(() => db.$disconnect());

// Next keeps hidden copies of the page while it streams or moves between routes.
const mainContent = (page: Page) => page.locator("#main-content").filter({ visible: true });
// A click can land before the development server has made the page interactive.
const agree = (page: Page) =>
  expect(() =>
    page.getByRole("checkbox", { name: /I agree to the Terms/ }).check({ timeout: 2_000 })
  ).toPass();
async function fillBuyer(page: Page, email: string) {
  await agree(page);
  await page.locator("#purchaserFirstName").fill("Alex");
  await page.locator("#purchaserLastName").fill("Buyer");
  await page.locator("#purchaserEmail").fill(email);
}
async function pay(page: Page, button: RegExp, pence: number) {
  await page.getByRole("button", { name: button }).click();
  await expect(page.locator("[data-amount]")).toHaveText(String(pence));
}
const bookingFor = (purchaserEmail: string) =>
  db.retreatBooking.findFirstOrThrow({
    where: { purchaserEmail },
    include: { instalments: { orderBy: { sequence: "asc" } }, attendees: true, items: true },
  });
const emailsFor = (bookingId: string) =>
  db.emailDelivery.findMany({
    where: { metadataJson: { path: ["bookingId"], equals: bookingId } },
    orderBy: { createdAt: "asc" },
  });
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include("#main-content")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((item) => `${item.id}: ${item.nodes[0].target}`)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function signIn(page: Page, email: string) {
  const user = await db.user.create({
    data: { email, firstName: "Sam", lastName: "Lee", emailVerified: new Date() },
  });
  const token = await encode({
    token: { id: user.id, sub: user.id, email, role: "student", name: "Sam Lee" },
    secret: process.env.AUTH_SECRET!,
    salt: "authjs.session-token",
  });
  await page
    .context()
    .addCookies([
      { name: "authjs.session-token", value: token, url: test.info().project.use.baseURL! },
    ]);
  return user;
}
const stirlingCheckout = (extra = "") =>
  `/retreats/${stirlingSlug}/checkout?room=convertible-private&guests=2&beds=twin${extra}`;

test.describe("Stirling", () => {
  test("shows one deadline on the event page and carries room and beds into checkout", async ({
    page,
  }) => {
    await page.goto(`/retreats/${stirlingSlug}`);
    await expect(page.locator("#booking").getByText(sentence)).toBeVisible();
    await expect(page.locator("#cancellation")).toContainText(sentence);
    await expect(mainContent(page)).not.toContainText(/13 March|16 April/);
    await page.goto(stirlingCheckout());
    await expect(page.getByLabel("Selected room details")).toContainText("Two people · Twin beds");
    await expect(page.locator("#main-content form")).toContainText(sentence);
    await expect(page.getByRole("button", { name: /^Pay in full/ })).toContainText(
      "Pay the full amount today, with no remaining balance."
    );
    await accessible(page);
  });

  test("takes a deposit after a declined card and a cancelled payment", async ({ page }) => {
    const email = newEmail("deposit");
    await page.goto(stirlingCheckout());
    await fillBuyer(page, email);
    await pay(page, /^Continue to payment · £225/, 22500);
    await page.getByRole("button", { name: "Pay with a declined card" }).click();
    await expect(page.getByRole("alert")).toHaveText("Your card was declined.");
    expect((await bookingFor(email)).paymentStatus).toBe("unpaid");
    await page.getByRole("link", { name: "Back to the website" }).click();
    await expect(page.getByText(/Checkout was cancelled/)).toHaveCount(1);
    await expect(page.getByLabel("Selected room details")).toContainText("Two people · Twin beds");

    const retry = newEmail("deposit-retry");
    await fillBuyer(page, retry);
    await pay(page, /^Continue to payment · £225/, 22500);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
    await expect(page.locator("dl").filter({ visible: true })).toContainText(
      "Remaining balance due 8th March 2027"
    );
    const booking = await bookingFor(retry);
    expect(booking).toMatchObject({
      paymentStatus: "deposit_paid",
      bedPreference: "twin",
      balanceAmountPence: 67500,
      balanceDueAt: deadline,
    });
    expect(booking.instalments[1].dueAt).toEqual(deadline);
    const [confirmation] = (await emailsFor(booking.id)).filter(
      (item) => item.templateKey === "retreat-deposit-confirmation"
    );
    expect(JSON.stringify(confirmation.payloadJson)).toContain(sentence);

    await page.goto(`/retreats/balance/${booking.balancePaymentUrlToken}`);
    await expect(mainContent(page)).toContainText("8 March 2027");
  });

  test("lets a deposit booking pay its balance online", async ({ page }) => {
    const email = newEmail("balance");
    await page.goto(stirlingCheckout());
    await fillBuyer(page, email);
    await pay(page, /^Continue to payment · £225/, 22500);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
    const booking = await bookingFor(email);
    await page.goto(`/retreats/balance/${booking.balancePaymentUrlToken}`);
    await pay(page, /^Pay balance now/, 67500);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page).toHaveURL(/checkout=success/);
    expect(await bookingFor(email)).toMatchObject({
      paymentStatus: "paid_in_full",
      balancePaidPence: 67500,
    });
    const again = await page.request.post(`/api/retreats/bookings/${booking.id}/balance-checkout`, {
      data: { token: booking.balancePaymentUrlToken },
    });
    expect(again.status()).toBe(400);
  });

  test("takes full payment without mentioning a balance", async ({ page }) => {
    const email = newEmail("full");
    await page.goto(stirlingCheckout("&pay=full"));
    await fillBuyer(page, email);
    await pay(page, /^Continue to payment · £900/, 90000);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
    await expect(page.locator("dl").filter({ visible: true })).not.toContainText(
      "Remaining balance"
    );
    const booking = await bookingFor(email);
    expect(booking).toMatchObject({ paymentStatus: "paid_in_full", balanceAmountPence: 0 });
    const [confirmation] = (await emailsFor(booking.id)).filter(
      (item) => item.templateKey === "retreat-deposit-confirmation"
    );
    const text = JSON.stringify(confirmation.payloadJson);
    expect(text).toContain("up to and including 8 March 2027");
    expect(text).not.toContain("remaining balance is due");
  });
});

test.describe("The Nature of Connection", () => {
  const checkout = (guests: number, slug = connectionSlug) =>
    `/retreats/${slug}/checkout?room=standard&guests=${guests}`;

  test("books one person for £35", async ({ page }) => {
    const email = newEmail("one");
    await page.goto(checkout(1));
    await expect(page.getByText("Your second guest")).toHaveCount(0);
    await fillBuyer(page, email);
    await pay(page, /£35/, 3500);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
    expect(await bookingFor(email)).toMatchObject({
      paymentStatus: "paid_in_full",
      totalPricePence: 3500,
      attendeeCount: 1,
    });
  });

  test("says the booking is being checked until the payment has been applied", async ({ page }) => {
    const email = newEmail("slow");
    await page.goto(checkout(1));
    await fillBuyer(page, email);
    await pay(page, /£35/, 3500);
    await page.getByRole("button", { name: "Pay with a slow notice" }).click();
    const checking = page.getByRole("heading", { name: "We’re checking your booking" });
    const message = mainContent(page).getByText(
      "We’ve received your payment. Please don’t pay again."
    );
    await expect(checking).toBeVisible();
    await expect(message).toBeVisible();
    await expect(mainContent(page).getByRole("status")).toHaveText(
      "This page will update automatically for up to two minutes. You can close it at any time. We’ll email you with an update."
    );
    await expect(
      page.getByRole("link", { name: /Sign in or create|attendee details/ })
    ).toHaveCount(0);
    await accessible(page);
    await page.reload();
    await expect(message).toBeVisible();
    expect(await bookingFor(email)).toMatchObject({ paymentStatus: "unpaid" });

    // The notice arrives, twice. The page moves on without being reloaded.
    const session = new URL(page.url()).searchParams.get("session_id");
    const notice = await page.request.get(`http://127.0.0.1:3798/retry/${session}`);
    expect(await notice.json()).toEqual({ same: 200, fresh: 200 });
    await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
    await expect(checking).toHaveCount(0);
    const booking = await bookingFor(email);
    expect(booking).toMatchObject({ paymentStatus: "paid_in_full" });
    expect(
      (await emailsFor(booking.id)).filter(
        (item) => item.templateKey === "retreat-deposit-confirmation"
      )
    ).toHaveLength(1);
  });

  test("waits for a bank payment, then says when it has failed", async ({ page }) => {
    const email = newEmail("bank");
    await page.goto(checkout(1));
    await fillBuyer(page, email);
    await pay(page, /£35/, 3500);
    await page.getByRole("button", { name: "Pay by bank" }).click();
    await expect(
      page.getByRole("heading", { name: "We’re waiting for your payment to be confirmed" })
    ).toBeVisible();
    await expect(page.getByText(/Payment received/)).toHaveCount(0);
    await accessible(page);

    const session = new URL(page.url()).searchParams.get("session_id");
    const failed = await page.request.get(`http://127.0.0.1:3798/fail/${session}`);
    expect(await failed.json()).toEqual({ status: 200 });
    await expect(
      page.getByRole("heading", { name: "Your payment didn’t go through" })
    ).toBeVisible();
    await expect(mainContent(page)).toContainText("Your place hasn’t been booked.");
    await expect(mainContent(page)).not.toContainText(/refund/i);
    await expect(page.getByRole("link", { name: "Try again" })).toHaveAttribute(
      "href",
      `/retreats/${connectionSlug}`
    );
    await accessible(page);
    expect(await bookingFor(email)).toMatchObject({ paymentStatus: "failed" });
  });

  test("emails a pair's guest directly, once, however often payment is confirmed", async ({
    page,
  }) => {
    const [buyer, guest] = [newEmail("pair"), newEmail("guest")];
    await page.goto(checkout(2));
    const main = mainContent(page);
    for (const copy of [
      "Your second guest",
      "Each of you will need to complete your own registration details before the workshop. You can join from the same device or from different locations.",
      "How would you like to share their invitation?",
      "Email an invitation directly to my guest.",
      "Send me a link to share with them.",
    ])
      await expect(main.getByText(copy, { exact: true })).toBeVisible();
    await expect(main).not.toContainText(/gift recipient|email the gift/i);
    await accessible(page);
    await fillBuyer(page, buyer);
    await page.locator("#guestTwoFirstName").fill("Sam");
    await page.locator("#guestTwoLastName").fill("Lee");
    await page.locator("#guestTwoEmail").fill(guest);
    await pay(page, /£50/, 5000);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByText(/We’ll email Sam their own invitation/)).toHaveCount(1);
    const session = new URL(page.url()).searchParams.get("session_id");
    const retry = await page.request.get(`http://127.0.0.1:3798/retry/${session}`);
    expect(await retry.json()).toEqual({ same: 200, fresh: 200 });

    const booking = await bookingFor(buyer);
    expect(booking).toMatchObject({ paymentStatus: "paid_in_full", attendeeCount: 2 });
    const emails = await emailsFor(booking.id);
    const invitations = emails.filter((item) => item.templateKey === "retreat-registration");
    // The buyer's confirmation is their only email, and links to their own setup.
    expect(invitations.map((item) => item.toEmail)).toEqual([guest]);
    const confirmations = emails.filter(
      (item) => item.templateKey === "retreat-deposit-confirmation"
    );
    expect(confirmations.map((item) => item.toEmail)).toEqual([buyer]);
    expect(JSON.stringify(confirmations[0].payloadJson)).toContain("Complete your setup");
  });

  test("gives the buyer a private link their guest can use once", async ({ page, browser }) => {
    const buyer = newEmail("sharer");
    await page.goto(checkout(2));
    await fillBuyer(page, buyer);
    await page.getByLabel("Send me a link to share with them.").check();
    await expect(page.locator("#guestTwoEmail")).toHaveCount(0);
    await page.locator("#guestTwoFirstName").fill("Sam");
    await page.locator("#guestTwoLastName").fill("Lee");
    await pay(page, /£50/, 5000);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByText(/We’ll email you a link to share with Sam/)).toHaveCount(1);

    const booking = await bookingFor(buyer);
    const place = booking.attendees.find((item) => !item.isPrimary)!;
    const invitations = (await emailsFor(booking.id)).filter(
      (item) => item.templateKey === "retreat-registration"
    );
    expect(invitations.map((item) => item.toEmail)).toEqual([buyer]);
    const link = `/dashboard/retreats/registration/${place.id}?claim=${place.claimToken}`;
    expect(JSON.stringify(invitations.map((item) => item.payloadJson))).toContain(
      encodeURIComponent(link)
    );

    const openAs = async (email: string) => {
      const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
      const visitor = await context.newPage();
      const user = await signIn(visitor, email);
      await visitor.goto(link);
      return { visitor, user };
    };
    // Signed out, the login page must keep the whole link.
    const anonymous = await (await browser.newContext()).newPage();
    await anonymous.goto(`${test.info().project.use.baseURL}${link}`);
    await expect(anonymous).toHaveURL(new RegExp(place.claimToken!));

    const purchaser = await openAs(buyer);
    await expect(
      purchaser.visitor.getByRole("heading", { name: "Sign in with your own account" })
    ).toBeVisible();

    const guestEmail = newEmail("claimer");
    const guest = await openAs(guestEmail);
    await guest.visitor.getByRole("button", { name: "Add this workshop to My Studio" }).click();
    await expect
      .poll(async () => (await db.retreatAttendee.findUnique({ where: { id: place.id } }))?.status)
      .toBe("claimed");
    expect(await db.retreatAttendee.findUnique({ where: { id: place.id } })).toMatchObject({
      userId: guest.user.id,
      email: guestEmail,
      status: "claimed",
      claimToken: null,
    });
    expect(
      await db.retreatOnlineAccessEntitlement.count({
        where: { bookingId: booking.id, userId: guest.user.id, liveAccessEnabled: true },
      })
    ).toBe(1);

    const stranger = await openAs(newEmail("stranger"));
    await expect(
      stranger.visitor.getByRole("heading", { name: "Sign in with your own account" })
    ).toBeVisible();
  });

  test("a pair takes both remaining places", async ({ page }) => {
    const slug = lastPairSlug(test.info().project.name);
    const fillPair = async (buyer: string) => {
      await fillBuyer(page, buyer);
      await page.locator("#guestTwoFirstName").fill("Sam");
      await page.locator("#guestTwoLastName").fill("Lee");
      await page.locator("#guestTwoEmail").fill(newEmail("last-guest"));
      await pay(page, /£50/, 5000);
    };
    await page.goto(checkout(2, slug));
    const changedMind = newEmail("changed-mind");
    await fillPair(changedMind);
    // Going back frees both places, so the same buyer can book them straight away.
    // The first try fails here. Development runs each effect twice, so that is two requests.
    await page.route("**/checkout/release", (route) => route.fulfill({ status: 502, json: {} }), {
      times: 2,
    });
    await page.getByRole("link", { name: "Back to the website" }).click();
    await expect(page.getByText(/Checkout was cancelled/)).toHaveCount(1);
    await expect(page).not.toHaveURL(/hold=/);
    expect((await bookingFor(changedMind)).bookingStatus).toBe("cancelled");
    await fillPair(newEmail("last"));
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
    const date = await db.retreatDate.findFirstOrThrow({ where: { retreatSlug: slug } });
    const terms = await db.policyDocumentVersion.findFirstOrThrow({
      where: { type: "terms", isCurrent: true },
    });
    const refused = await page.request.post(`/api/retreats/${slug}/checkout`, {
      data: {
        retreatDateId: date.externalDateId,
        roomOptionId: "standard",
        guestCount: 1,
        purchaseMode: "self",
        purchaserFirstName: "Too",
        purchaserLastName: "Late",
        purchaserEmail: newEmail("late"),
        acceptedTermsVersion: terms.version,
      },
    });
    expect(refused.status()).toBe(409);
  });

  test("fills in a signed-in buyer's details and lets them be replaced", async ({ page }) => {
    const email = newEmail("prefilled");
    await signIn(page, email);
    await page.goto(checkout(1));
    const [firstName, address] = ["#purchaserFirstName", "#purchaserEmail"].map((id) =>
      page.locator(id)
    );
    await expect(firstName).toHaveValue("Sam");
    await expect(address).toHaveValue(email);
    await firstName.clear();
    await address.clear();
    await expect(firstName).toHaveValue("");
    await expect(address).toHaveValue("");
    await address.pressSequentially("other@example.test");
    await expect(address).toHaveValue("other@example.test");
    await expect(firstName).toHaveValue("");
  });

  test("keeps gifts separate from pairs", async ({ page }) => {
    const buyer = newEmail("giver");
    const recipient = newEmail("recipient");
    await page.goto(`${checkout(1)}&gift=1`);
    await expect(page.getByRole("heading", { name: "Gift details" })).toBeVisible();
    await expect(page.getByText("Your second guest")).toHaveCount(0);
    await fillBuyer(page, buyer);
    await page.locator("#recipientFirstName").fill("Robin");
    await page.locator("#recipientLastName").fill("Gift");
    await page.locator("#recipientEmail").fill(recipient);
    await page.getByLabel("Send me the gift link to share myself.").check();
    await pay(page, /£35/, 3500);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByText(/The gift email goes to you to pass on/)).toHaveCount(1);
    const gift = await db.giftPurchase.findFirstOrThrow({ where: { purchaserEmail: buyer } });
    expect(gift).toMatchObject({ status: "purchased", deliveryTarget: "buyer" });
    expect(await db.retreatBooking.count({ where: { purchaserEmail: buyer } })).toBe(0);
  });
});
