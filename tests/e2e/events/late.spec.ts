import { expect, test } from "@playwright/test";
import { scratchDb, stirlingSlug } from "./seed";

// Runs with EVENTS_LATE=1: the test clock reads 9 March 2027, just after the deposit deadline.
const db = scratchDb();
const notice =
  "Full payment is due when you book because the deposit deadline, 8 March 2027, has passed. Shruti reviews cancellations individually.";
const panel =
  "As we’re now closer to the retreat, full payment is due when you book. If you need to cancel, please get in touch and I’ll review your booking individually.";
test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem("newsletter_shown", "true"))
);
test.afterAll(() => db.$disconnect());

test("Stirling takes full payment only once the deposit deadline has passed", async ({ page }) => {
  const email = `late-${test.info().project.name}-${Date.now()}@events.example.test`;
  await page.goto(`/retreats/${stirlingSlug}`);
  await expect(page.locator("#booking").getByText(panel)).toBeVisible();
  await expect(page.locator("#booking")).not.toContainText(/deadline|Pay in full when you book/);
  await expect(page.locator("#cancellation")).toContainText(notice);
  await expect(page.locator("#booking")).not.toContainText(
    /Secure your place with a|Deposit today/
  );

  await page.goto(`/retreats/${stirlingSlug}/checkout?room=convertible-private&guests=2&beds=twin`);
  // The booking summary beside the form.
  await expect(
    page.locator("#main-content").filter({ visible: true }).getByText(notice)
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pay a deposit|^Pay deposit/ })).toHaveCount(0);
  await expect(() =>
    page.getByRole("checkbox", { name: /I agree to the Terms/ }).check({ timeout: 2_000 })
  ).toPass();
  await page.locator("#purchaserFirstName").fill("Alex");
  await page.locator("#purchaserLastName").fill("Buyer");
  await page.locator("#purchaserEmail").fill(email);
  const request = page.waitForRequest(`**/api/retreats/${stirlingSlug}/checkout`);
  await page.getByRole("button", { name: /£900/ }).last().click();
  const sent = (await request).postDataJSON();
  await expect(page.locator("[data-amount]")).toHaveText("90000");
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
  const booking = await db.retreatBooking.findFirstOrThrow({ where: { purchaserEmail: email } });
  expect(booking).toMatchObject({
    paymentStatus: "paid_in_full",
    totalPricePence: 90000,
    balanceAmountPence: 0,
  });
  await expect
    .poll(async () => {
      const emails = await db.emailDelivery.findMany({
        where: {
          templateKey: "retreat-deposit-confirmation",
          metadataJson: { path: ["bookingId"], equals: booking.id },
        },
      });
      return JSON.stringify(emails.map((item) => item.payloadJson));
    })
    .toContain(notice);

  // A page opened before the deadline still asks for a deposit: it must be refused, not charged.
  const stale = `stale-${email}`;
  const response = await page.request.post(`/api/retreats/${stirlingSlug}/checkout`, {
    data: { ...sent, purchaserEmail: stale, paymentOption: "deposit" },
  });
  expect(response.status()).toBe(409);
  expect(await response.text()).toContain("full payment is now due when you book");
  expect(await db.retreatBooking.count({ where: { purchaserEmail: stale } })).toBe(0);
});
