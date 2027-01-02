import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const [device, width] of [
  ["a laptop", 1280],
  ["a phone", 390],
] as const)
  test(`the privacy policy is readable on ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/privacy");
    await expect(
      page.getByRole("heading", { name: "8. How long we keep information", level: 2 })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "If you ask us to delete your account", level: 3 })
    ).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .include("article")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(wide).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath("page.png"), fullPage: true });
  });
