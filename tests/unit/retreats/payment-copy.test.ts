import { render } from "@react-email/render";
import { describe, expect, it } from "vitest";
import RetreatPaymentReturnedEmail, {
  paymentReturnedText,
} from "@/emails/retreat-payment-returned";
import {
  formatPayment,
  paymentFailedCopy,
  paymentReturnedCopy,
  refundCopy,
} from "@/lib/retreats/payment-copy";

const base = { event: "Test weekend", amount: "£225", isGift: false } as const;

describe("payment wording", () => {
  it("shows whole pounds without pence", () => {
    expect(formatPayment(22500, "GBP")).toBe("£225");
    expect(formatPayment(22550, "GBP")).toBe("£225.50");
  });

  it("gives a refund time only for cards", () => {
    expect(refundCopy("refunded", "£225", true)).toBe(
      "We’ve refunded £225 to the card or account you paid with. It usually takes 5 to 10 working days to show, depending on your bank."
    );
    expect(refundCopy("refunded", "£225")).not.toContain("working days");
  });

  it.each(["unavailable", "cancelled", "duplicate"] as const)(
    "keeps the %s outcome apart from what is happening to the money",
    (reason) => {
      for (const state of ["refunded", "processing", "action", "failed"] as const) {
        const { subject, heading, paragraphs } = paymentReturnedCopy({ ...base, reason, state });
        expect(paragraphs[1]).toBe(refundCopy(state, "£225"));
        expect(paragraphs.join(" ")).not.toMatch(/nothing you need to do/);
        if (state === "failed" || state === "action")
          expect(`${subject} ${heading} ${paragraphs}`).not.toMatch(
            /We’re refunding|We’ve refunded/
          );
      }
    }
  );

  it("speaks about the gift or the recipient when the buyer is not coming", () => {
    const { heading, paragraphs } = paymentReturnedCopy({
      ...base,
      reason: "unavailable",
      state: "free",
      isGift: true,
    });
    expect(heading).toBe("Your gift isn’t confirmed.");
    expect(paragraphs.at(-1)).toContain("give this as a gift");
    expect(paymentFailedCopy("Test weekend", "gift").paragraphs[0]).toContain(
      "the recipient’s place hasn’t been booked"
    );
  });

  it("puts the references in both versions of an admin email", async () => {
    const email = {
      firstName: "Shruti",
      heading: "A refund didn’t go through.",
      paragraphs: ["Check it."],
      details: [
        ["Booking reference", "booking-1"],
        ["Stripe refund", "re_1"],
      ] as Array<[string, string]>,
    };
    const html = (await render(RetreatPaymentReturnedEmail(email))).replace(/<!--.*?-->/g, "");
    for (const text of ["Booking reference: booking-1", "Stripe refund: re_1"]) {
      expect(html).toContain(text);
      expect(paymentReturnedText(email)).toContain(text);
    }
  });
});
