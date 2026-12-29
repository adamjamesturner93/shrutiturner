import { expect, test, type Page } from "@playwright/test";
import { connectionSlug, scratchDb, stirlingSlug } from "./seed";

// Real Stripe sandbox Checkout and signed webhooks. Opt in with STRIPE_SANDBOX=1.
const db = scratchDb();
const bridge = "http://127.0.0.1:3798";
let count = 0;
const newEmail = (name: string) =>
  `${name}-${test.info().project.name}-${Date.now()}-${++count}@example.com`;

test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"))
);
test.afterAll(() => db.$disconnect());

async function startCheckout(page: Page, path: string, email: string, amount: string, pair = "") {
  await page.goto(path);
  // Also shows the page is interactive before anything is typed.
  await expect(() =>
    page.getByRole("checkbox", { name: /I agree to the Terms/ }).check({ timeout: 2_000 })
  ).toPass();
  await page.locator("#purchaserFirstName").fill("Alex");
  await page.locator("#purchaserLastName").fill("Buyer");
  await page.locator("#purchaserEmail").fill(email);
  if (pair) {
    await page.locator("#guestTwoFirstName").fill("Sam");
    await page.locator("#guestTwoLastName").fill("Lee");
    await page.locator("#guestTwoEmail").fill(pair);
  }
  await page.getByRole("button", { name: new RegExp(`^Continue to payment · ${amount}`) }).click();
  await page.waitForURL(/checkout\.stripe\.com/);
  await expect(page.getByText(`${amount}.00`).first()).toBeVisible();
}
const stripeForm = (page: Page) => page.frameLocator('iframe[src*="elements-inner-habanero"]');
async function payByCard(page: Page, number: string) {
  const form = stripeForm(page);
  const card = form.locator("#payment-numberInput");
  if (!(await card.isVisible()))
    await form.getByText("Card", { exact: true }).first().dispatchEvent("click");
  await card.fill(number);
  await form.locator("#payment-expiryInput").fill("12 / 34");
  await form.locator("#payment-cvcInput").fill("123");
  await form.locator("#payment-nameInput").fill("Alex Buyer");
  await form.locator("#payment-countryInput").selectOption("GB");
  const postcode = form.locator("#payment-postalCodeInput");
  if (await postcode.isVisible()) await postcode.fill("SW1A 1AA");
  const link = form.locator("#payment-linkOptInInput");
  if (await link.isChecked()) await link.uncheck({ force: true });
  // The keyboard works at every size; clicks miss inside Stripe's frame in the phone layout.
  await form.getByTestId("payment-form-submit-button").press("Enter");
}
const paidBooking = async (page: Page, purchaserEmail: string) => {
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({
    timeout: 60_000,
  });
  return db.retreatBooking.findFirstOrThrow({ where: { purchaserEmail } });
};
const emailCount = (bookingId: string) =>
  db.emailDelivery.count({ where: { metadataJson: { path: ["bookingId"], equals: bookingId } } });

test("The Nature of Connection: one person pays £35", async ({ page }) => {
  const email = newEmail("one");
  await startCheckout(
    page,
    `/retreats/${connectionSlug}/checkout?room=standard&guests=1`,
    email,
    "£35"
  );
  await payByCard(page, "4242424242424242");
  expect(await paidBooking(page, email)).toMatchObject({
    paymentStatus: "paid_in_full",
    totalPricePence: 3500,
    attendeeCount: 1,
  });
});

test("The Nature of Connection: two people pay £50, and a resent webhook sends nothing twice", async ({
  page,
}) => {
  const email = newEmail("pair");
  await startCheckout(
    page,
    `/retreats/${connectionSlug}/checkout?room=standard&guests=2`,
    email,
    "£50",
    newEmail("guest")
  );
  await payByCard(page, "4242424242424242");
  const booking = await paidBooking(page, email);
  expect(booking).toMatchObject({
    paymentStatus: "paid_in_full",
    totalPricePence: 5000,
    attendeeCount: 2,
  });
  await expect.poll(() => emailCount(booking.id)).toBeGreaterThanOrEqual(3);
  const before = await emailCount(booking.id);
  const session = new URL(page.url()).searchParams.get("session_id");
  const events = await (
    await page.request.get(`${bridge}/v1/events?type=checkout.session.completed&limit=20`)
  ).json();
  const event = events.data.find(
    (item: { data: { object: { id: string } } }) => item.data.object.id === session
  );
  const resent = await (await page.request.get(`${bridge}/resend/${event.id}`)).json();
  expect(resent.id).toBe(event.id);
  await page.waitForTimeout(5_000);
  expect(await emailCount(booking.id)).toBe(before);
});

for (const [name, extra, amount, expected] of [
  ["deposit", "", "£225", { paymentStatus: "deposit_paid", balanceAmountPence: 67500 }],
  ["full payment", "&pay=full", "£900", { paymentStatus: "paid_in_full", balanceAmountPence: 0 }],
] as const)
  test(`Stirling ${name}: a declined card can be retried`, async ({ page }) => {
    const email = newEmail("stirling");
    await startCheckout(
      page,
      `/retreats/${stirlingSlug}/checkout?room=convertible-private&guests=2&beds=twin${extra}`,
      email,
      amount
    );
    await payByCard(page, "4000000000000002");
    await expect(
      stripeForm(page)
        .getByText(/declined/i)
        .first()
    ).toBeVisible();
    expect(
      await db.retreatBooking.findFirstOrThrow({ where: { purchaserEmail: email } })
    ).toMatchObject({ paymentStatus: "unpaid" });
    await payByCard(page, "4242424242424242");
    expect(await paidBooking(page, email)).toMatchObject({ ...expected, bedPreference: "twin" });
  });

test("Stirling: a deposit booking pays its remaining balance", async ({ page }) => {
  const email = newEmail("balance");
  await startCheckout(
    page,
    `/retreats/${stirlingSlug}/checkout?room=convertible-private&guests=2&beds=twin`,
    email,
    "£225"
  );
  await payByCard(page, "4242424242424242");
  const booking = await paidBooking(page, email);
  expect(booking).toMatchObject({ paymentStatus: "deposit_paid", balanceAmountPence: 67500 });

  await page.goto(`/retreats/balance/${booking.balancePaymentUrlToken}`);
  await page.getByRole("button", { name: /^Pay balance now/ }).click();
  await page.waitForURL(/checkout\.stripe\.com/);
  await expect(page.getByText("£675.00").first()).toBeVisible();
  await payByCard(page, "4242424242424242");
  await page.waitForURL(/checkout=success/, { timeout: 60_000 });
  // The signed webhook, not the return page, records the payment.
  await expect
    .poll(
      async () =>
        (await db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } })).paymentStatus,
      { timeout: 30_000 }
    )
    .toBe("paid_in_full");
  expect(await db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
    depositPaidPence: 22500,
    balancePaidPence: 67500,
  });
});
