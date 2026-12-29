import { expect, test } from "@playwright/test";
import { db } from "../../helpers/db";
import {
  CURRENT_HEALTH_DATA_CONSENT_VERSION,
  CURRENT_HEALTH_WAIVER_VERSION,
  CURRENT_TERMS_VERSION,
} from "@/data/legal-documents";
import { loginWithEmail, makeE2eAuthEmail } from "../../helpers/auth";

test("account page saves profile and preference updates while keeping email disabled", async ({
  page,
}) => {
  const email = makeE2eAuthEmail("account-profile");
  await db.user.create({
    data: {
      email,
      firstName: "Casey",
      lastName: "Reader",
      dob: new Date("1990-04-12"),
      gender: "prefer_not_to_say",
      ethnicity: "prefer_not_to_say",
      timezone: "Europe/London",
      dateFormat: "DD/MM/YYYY",
      isOnboarded: true,
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      acceptedHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
      healthAgreedAt: new Date(),
      hasAgreedToHealth: true,
      hasConsentedToHealthData: true,
      acceptedHealthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    },
  });

  await loginWithEmail(page, email);
  await page.goto("/dashboard/account");

  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeDisabled();

  await page.getByLabel("What should I call you?").fill("Taylor");
  await page.getByLabel("Date of Birth").fill("1989-02-14");
  // Wait for the save itself: "Unsaved changes" also matches the text "Saved".
  const profileSaved = page.waitForResponse(
    (response) => response.url().endsWith("/api/me") && response.request().method() === "PATCH"
  );
  await page.getByRole("button", { name: "Save Profile" }).click();
  expect((await profileSaved).ok()).toBeTruthy();

  await page.goto("/dashboard/account?section=preferences");
  await page.locator("#timezone").click();
  await page.getByRole("option", { name: /New York/ }).click();
  await page.locator("#dateFormat").click();
  await page.getByRole("option", { name: /MM\/DD\/YYYY/ }).click();
  const preferencesSaved = page.waitForResponse(
    (response) => response.url().endsWith("/api/me") && response.request().method() === "PATCH"
  );
  await page.getByRole("button", { name: "Save Preferences" }).click();
  const savedResponse = await preferencesSaved;
  expect(savedResponse.ok()).toBeTruthy();
  expect(savedResponse.request().postDataJSON()).toMatchObject({
    timezone: "America/New_York",
    dateFormat: "MM/DD/YYYY",
  });
  await expect(page.getByText("Saved")).toBeVisible({ timeout: 15000 });

  await page.reload();
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(page.getByLabel("What should I call you?")).toHaveValue("Taylor");
  await expect(page.getByLabel("Date of Birth")).toHaveValue("1989-02-14");

  await page.goto("/dashboard/account?section=preferences");
  await expect(page.locator("#timezone")).toContainText("New York");
  await expect(page.locator("#dateFormat")).toContainText("MM/DD/YYYY");
});

test("health profile can be updated from the signed-in health page and persists on reload", async ({
  page,
}) => {
  const email = makeE2eAuthEmail("health-profile");
  await db.user.create({
    data: {
      email,
      firstName: "Morgan",
      lastName: "Member",
      dob: new Date("1991-06-06"),
      isOnboarded: true,
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      acceptedHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
      healthAgreedAt: new Date(),
      hasAgreedToHealth: true,
      hasConsentedToHealthData: true,
      acceptedHealthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    },
  });

  const participant = await db.user.findUniqueOrThrow({ where: { email } });
  const healthPolicy = await db.policyDocumentVersion.findFirst({
    where: { type: "health_data", isCurrent: true },
  });
  if (healthPolicy) {
    await db.acceptanceEvent.create({
      data: {
        userId: participant.id,
        type: "health_data",
        policyVersionId: healthPolicy.id,
        version: healthPolicy.version,
        acceptanceSurface: "account-regression-fixture",
        acceptedAt: new Date(),
      },
    });
  }
  await loginWithEmail(page, email);
  await page.goto("/dashboard/health");

  await expect(page.getByRole("heading", { name: "Health Profile", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Complete health profile" }).click();
  await page.getByRole("button", { name: "Physical Health" }).click();
  await page.getByLabel("Autoimmune condition").check();
  await page
    .getByPlaceholder(/rheumatoid arthritis, lupus, psoriatic arthritis, MS/i)
    .fill("Psoriatic arthritis affecting lower back and hips.");
  await page
    .getByPlaceholder(/I have morning stiffness for ~30 mins/i)
    .fill("Prefers to begin with a gentler warmup.");
  await page.getByRole("button", { name: "Save Health Profile" }).click();

  await expect(page.getByText("Autoimmune condition")).toBeVisible();
  await expect(page.getByText("Psoriatic arthritis affecting lower back and hips.")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Autoimmune condition")).toBeVisible();
  await expect(page.getByText("Prefers to begin with a gentler warmup.")).toBeVisible();
});

test("account page saves notification preferences", async ({ page }) => {
  const email = makeE2eAuthEmail("account-notifications");
  await db.user.create({
    data: {
      email,
      firstName: "Jordan",
      lastName: "Signals",
      dob: new Date("1990-08-09"),
      isOnboarded: true,
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      acceptedHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
      healthAgreedAt: new Date(),
      hasAgreedToHealth: true,
      hasConsentedToHealthData: true,
      acceptedHealthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    },
  });

  await loginWithEmail(page, email);
  await page.goto("/dashboard/account");

  await page.getByRole("link", { name: "Newsletter" }).click();
  await page.getByRole("checkbox", { name: /Newsletter subscription/ }).uncheck();
  await page.getByRole("button", { name: "Update subscription" }).click();
  await expect(page.getByText("Saved")).toBeVisible({ timeout: 15000 });

  await page.reload();
  await page.getByRole("link", { name: "Newsletter" }).click();
  await expect(page.getByRole("checkbox", { name: /Newsletter subscription/ })).not.toBeChecked();
});

test("account page can complete missing legal agreements", async ({ page }) => {
  const email = makeE2eAuthEmail("account-legal");
  await db.user.create({
    data: {
      email,
      firstName: "Alex",
      lastName: "Pending",
      dob: new Date("1989-04-13"),
      isOnboarded: false,
    },
  });

  await loginWithEmail(page, email);
  await page.goto("/dashboard/account");

  await expect(page.getByText("You still need to accept required agreements.")).toBeVisible();
  await page.getByTestId("accept-terms-checkbox").locator('input[type="checkbox"]').check();
  await page.getByTestId("accept-health-checkbox").locator('input[type="checkbox"]').check();
  await expect(page.getByText("Terms accepted")).toBeVisible();
  await expect(page.getByText("Health & Liability Waiver accepted")).toBeVisible();
});
