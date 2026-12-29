import { expect, test } from "@playwright/test";

test("home page shows the updated hero and working philosophy section", async ({ page }) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", {
      name: /What would you love to be able to do\?/i,
    })
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Explore coaching" }).first()).toHaveAttribute(
    "href",
    "/coaching"
  );
  await expect(page.getByText("My approach")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "You'd quite like to know what you're doing and why." })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "You want to see what you're capable of." })
  ).toBeVisible();
});
