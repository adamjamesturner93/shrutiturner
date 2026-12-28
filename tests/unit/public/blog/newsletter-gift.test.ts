import { expect, it } from "vitest";
import { welcomeGiftDisplayTitle } from "@/lib/newsletter/lead-magnet";

it("uses the short welcome gift title and respects a replacement from Contentful", () => {
  expect(welcomeGiftDisplayTitle()).toBe("Rebuild Your Strength");
  expect(welcomeGiftDisplayTitle("A new subscriber gift.")).toBe("A new subscriber gift");
});
