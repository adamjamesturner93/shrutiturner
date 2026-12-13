import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RetreatTicketChoices } from "../../../src/components/retreat-ticket-choices";
test("pair prices are labelled and selectable by keyboard", async ({ page }) => {
  const markup = renderToStaticMarkup(
    createElement(RetreatTicketChoices, {
      rates: [
        { guestCount: 1, totalPricePence: 3500 },
        { guestCount: 2, totalPricePence: 5000 },
      ],
      currency: "GBP",
      selected: 1,
      places: 2,
      onSelect: () => {},
    })
  );
  await page.setContent(
    `<html lang="en"><title>Ticket choices</title><main>${markup}</main></html>`
  );
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: /One ticket/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("radio", { name: /Two tickets · £50 total.*save £10 each/ })
  ).toBeChecked();
  expect((await new AxeBuilder({ page }).include("fieldset").analyze()).violations).toEqual([]);
});
