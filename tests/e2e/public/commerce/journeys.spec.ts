import { expect, test } from "@playwright/test";
import {
  cleanupE2ECommerceData,
  createE2EBalanceBooking,
  createE2EProgrammeGift,
  createE2ESmallGroupRun,
} from "../../helpers/commerce";
import { loginWithEmail, makeE2eAuthEmail } from "../../helpers/auth";

test.beforeEach(async ({ page }) => {
  await cleanupE2ECommerceData();
  await page.addInitScript(() => {
    window.sessionStorage.setItem("newsletter_shown", "true");
  });
});

test.afterAll(async () => {
  await cleanupE2ECommerceData();
});

test("gift redemption page shows the seeded gift details and sign-in path", async ({ page }) => {
  const programme = await createE2ESmallGroupRun();
  const gift = await createE2EProgrammeGift(programme.id);

  await page.goto(`/gift/redeem/${gift.code}`);

  await expect(
    page.locator("h1", { hasText: "Shoulder Resilience & Mobility Gift" })
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in to redeem" })).toBeVisible();
  await expect(page.getByText("Enjoy this programme.")).toBeVisible();
  await expect(page.getByText("Tuesdays at 18:00")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue to sign in" })).toHaveAttribute(
    "href",
    `/login?redirect=/gift/redeem/${gift.code}`
  );
});

test("gift redemption shows the authenticated recipient email after profile hydration", async ({
  page,
}) => {
  const email = makeE2eAuthEmail("gift-recipient");
  const programme = await createE2ESmallGroupRun();
  const gift = await createE2EProgrammeGift(programme.id, email);
  await loginWithEmail(page, email);

  await page.goto(`/gift/redeem/${gift.code}`);

  const emailField = page.getByLabel("Email").first();
  await expect(emailField).toHaveValue(email);
  await expect(emailField).toHaveAttribute("readonly", "");
  await expect(page.getByText("This is the email on your signed-in account.")).toBeVisible();
});

test("retreat checkout gift flow posts the selected retreat details and redirects", async ({
  page,
  baseURL,
}) => {
  let requestBody: Record<string, unknown> | undefined;

  await page.route("**/api/retreats/the-middle-ground/checkout", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ checkoutUrl: `${baseURL}/e2e-retreat-checkout` }),
    });
  });

  await page.route("**/e2e-retreat-checkout", async (route) => {
    await route.fulfill({ status: 200, body: "retreat checkout ok" });
  });

  await page.goto(
    "/retreats/the-middle-ground/checkout?gift=1&date=the-middle-ground-2099-06-07&room=live-workshop-ticket"
  );

  await expect(
    page.getByRole("heading", { name: "Give someone a little time for themselves." })
  ).toBeVisible();
  for (const [id, value] of Object.entries({
    purchaserFirstName: "Taylor",
    purchaserLastName: "Jordan",
    purchaserEmail: "taylor@example.com",
    recipientFirstName: "Chris",
    recipientLastName: "Friend",
    recipientEmail: "chris@example.com",
  }))
    await page.locator(`#${id}`).fill(value);
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Continue to gift payment · £35" }).click();

  await expect(page).toHaveURL(/e2e-retreat-checkout$/);
  expect(requestBody).toMatchObject({
    purchaseMode: "gift",
    retreatDateId: "the-middle-ground-2099-06-07",
    roomOptionId: "live-workshop-ticket",
    purchaserFirstName: "Taylor",
    purchaserLastName: "Jordan",
    purchaserEmail: "taylor@example.com",
    recipientFirstName: "Chris",
    recipientLastName: "Friend",
    recipientEmail: "chris@example.com",
  });
});

test("retreat checkout shows a refresh-required message when guest legal versions are stale", async ({
  page,
}) => {
  await page.route("**/api/retreats/the-middle-ground/checkout", async (route) => {
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        code: "GUEST_LEGAL_ACCEPTANCE_REFRESH_REQUIRED",
        message:
          "The retreat legal agreements have changed. Refresh and review the latest versions before continuing.",
      }),
    });
  });

  await page.goto(
    "/retreats/the-middle-ground/checkout?date=the-middle-ground-2099-06-07&room=live-workshop-ticket"
  );

  await page.locator("#purchaserFirstName").fill("Taylor");
  await page.locator("#purchaserLastName").fill("Jordan");
  await page.locator("#purchaserEmail").fill("taylor@example.com");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Continue to payment · £35" }).click();

  await expect(
    page.getByText(
      "The retreat legal agreements have changed. Refresh and review the latest versions before continuing."
    )
  ).toBeVisible();
});

test("retreat balance page posts the token and redirects to balance checkout", async ({
  page,
  baseURL,
}) => {
  const booking = await createE2EBalanceBooking();
  let requestBody: Record<string, unknown> | undefined;

  await page.route(`**/api/retreats/bookings/${booking.id}/balance-checkout`, async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ checkoutUrl: `${baseURL}/e2e-balance-checkout` }),
    });
  });

  await page.route("**/e2e-balance-checkout", async (route) => {
    await route.fulfill({ status: 200, body: "balance checkout ok" });
  });

  await page.goto(`/retreats/balance/${booking.balancePaymentUrlToken}`);

  await expect(page.getByRole("heading", { name: "Retreat Balance Payment" })).toBeVisible();
  await expect(page.getByText("£1,350.00")).toBeVisible();
  await page.getByRole("button", { name: "Pay balance now" }).click();

  await expect(page).toHaveURL(/e2e-balance-checkout$/);
  expect(requestBody).toMatchObject({
    token: booking.balancePaymentUrlToken,
  });
});
