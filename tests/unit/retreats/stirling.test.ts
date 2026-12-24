import { createElement } from "react";
import { render } from "@react-email/render";
import RetreatBookingEmail from "@/emails/retreat-booking";
import { describe, expect, it } from "vitest";
import {
  retreatGiftCode,
  stirlingGiftTerms,
  stirlingGiftRefund,
  balanceDate,
  bookedStirlingTerms,
  publishedStirlingTerms,
  registrationInstructions,
  stirlingPaymentCopy,
  needsRefundReview,
  reviewedRefund,
  stirlingDateId,
  stirlingRefund,
  stirlingTerms,
} from "@/lib/retreats/stirling";
import {
  buildRetreatInstalmentPlan,
  getRoomPriceDeposit,
  quoteRetreatAccommodation,
} from "@/lib/retreats/pricing";

const date = { externalDateId: stirlingDateId, startsAt: new Date("2027-06-11T14:00:00Z") };
const terms = stirlingTerms(date)!;
const last = new Date("2027-03-13T23:59:59.999Z");
const due = new Date("2027-03-08T14:00:00Z");

describe("Stirling cancellation and booking", () => {
  it("isolates the published occurrence and handles the UK clock change", () => {
    const other = { ...date, externalDateId: "other" };
    expect(stirlingTerms(other)).toBeUndefined();
    expect(terms.depositRefundThrough).toBe("2027-03-13");
    expect(terms.notice).toContain("13 March 2027");
    const legacy = new Date("2027-04-16T14:00:00Z");
    expect(balanceDate(date, due, legacy)).toEqual(due);
    expect(balanceDate(other, due, legacy)).toEqual(legacy);
  });

  it("generates the published booking copy from UK dates and the active terms", () => {
    expect(stirlingPaymentCopy(terms, due)).toMatchObject({
      choice: "Secure your place with a 25% deposit or pay in full when you book.",
      deadlines:
        "Your deposit is refundable until 13 March 2027. Your remaining balance is due by 8 March 2027.",
      depositOption: "Reserve your place today and pay the remaining balance by 8 March 2027.",
    });
    expect(publishedStirlingTerms).toEqual(terms);
    expect(stirlingPaymentCopy(terms, null)).toBeUndefined();
    expect(stirlingPaymentCopy(undefined, due)).toBeUndefined();
    expect(stirlingPaymentCopy(terms, new Date("2027-04-10T23:30Z"))?.balanceDeadline).toBe(
      "11 April 2027"
    );
  });

  it("uses the agreed refund cutoff and rate even after the event is edited", () => {
    const booking = {
      retreatDate: { ...date, startsAt: new Date("2027-06-25") },
      refundPolicySnapshotJson: terms,
    };
    const saved = bookedStirlingTerms(booking)!;
    expect(saved.depositRefundThrough).toBe("2027-03-13");
    expect(stirlingRefund(saved, new Date("2027-03-14T00:00Z"), 42500, 10625, 0).manualReview).toBe(
      true
    );
    expect(
      bookedStirlingTerms({
        ...booking,
        refundPolicySnapshotJson: {
          notice: terms.notice,
          depositRefundThrough: terms.depositRefundThrough,
        },
      })
    ).toEqual(saved);
    expect(
      bookedStirlingTerms({
        ...booking,
        refundPolicySnapshotJson: { refundCutoffDaysBeforeStart: 56 },
      })
    ).toBeUndefined();
    expect(bookedStirlingTerms({ ...booking, giftPurchaseId: "gift" })).toBeUndefined();
  });

  it.each([false, true])(
    "explains guest registration and shows only outstanding dates (paid in full %s)",
    async (paidInFull) => {
      const html = await render(
        createElement(RetreatBookingEmail, {
          retreatName: "Stirling",
          retreatDates: "11–13 June 2027",
          totalPrice: "£900",
          depositAmount: "£225",
          remainderAmount: "£675",
          remainderDueDate: stirlingPaymentCopy(terms, due)!.balanceDeadline,
          refundNotes: terms.notice,
          guestInstructions: registrationInstructions,
          paidInFull,
        })
      );
      expect(html).toContain("separate registration email");
      expect(html).toContain("13 March 2027");
      expect(html.includes("8 March 2027")).toBe(!paidInFull);
      expect(html.includes("Remaining balance")).toBe(!paidInFull);
    }
  );

  it.each([
    ["bed_space", 1, 42500, 10625],
    ["bed_space", 1, 45000, 11250],
    ["whole_room", 1, 52500, 13125],
    ["whole_room", 1, 55000, 13750],
    ["whole_room", 2, 85000, 21250],
    ["whole_room", 2, 90000, 22500],
  ] as const)(
    "quotes %s for %i at %i pence",
    (bookingUnit, guestCount, totalPricePence, depositPence) => {
      const depositRule = {
        depositType: "percentage",
        depositPercentageBasisPoints: 2500,
      } as const;
      const quote = quoteRetreatAccommodation({
        bookingUnit,
        guestCount,
        quantity: 1,
        ratePlans: [{ guestCount, totalPricePence }],
        depositRule,
      });
      expect(
        getRoomPriceDeposit({ normalPricePence: totalPricePence, depositRule }, totalPricePence)
      ).toBe(depositPence);
      expect(quote.depositPence).toBe(depositPence);
      const plan = buildRetreatInstalmentPlan({
        totalPence: totalPricePence,
        depositPence,
        startsAt: date.startsAt,
        balanceDueAt: due,
      });
      const full = buildRetreatInstalmentPlan({
        totalPence: totalPricePence,
        depositPence,
        startsAt: date.startsAt,
        balanceDueAt: due,
        payInFull: true,
      });
      expect(full).toHaveLength(1);
      expect(full[0]).toMatchObject({
        amountPence: totalPricePence,
        kind: "full_payment",
        dueAt: null,
      });
      expect(stirlingRefund(terms, due, totalPricePence, totalPricePence, 0)).toMatchObject({
        manualReview: true,
        refundableAmountPence: depositPence,
      });
      expect(plan[1]).toMatchObject({ dueAt: due, amountPence: totalPricePence - depositPence });
      expect(stirlingRefund(terms, last, totalPricePence, depositPence, 0)).toMatchObject({
        manualReview: false,
        refundableAmountPence: depositPence,
      });
      expect(
        stirlingRefund(terms, new Date(last.getTime() + 1), totalPricePence, depositPence, 0)
      ).toMatchObject({ manualReview: true, refundableAmountPence: 0 });
    }
  );

  it("requires review beyond the deposit, validates amounts and retains the decision on retry", () => {
    const policySnapshotJson = stirlingRefund(terms, due, 42500, 43500, 0);
    expect(policySnapshotJson.refundableAmountPence).toBe(10625);
    expect(needsRefundReview({ status: "requested", policySnapshotJson })).toBe(true);
    expect(needsRefundReview({ status: "failed", policySnapshotJson })).toBe(false);
    for (const value of [undefined, 10624, 43501, 20000.5])
      expect(() => reviewedRefund(value, 10625, 43500)).toThrow();
    expect(reviewedRefund(10625, 10625, 43500)).toBe(10625);
    expect(reviewedRefund(43500, 10625, 43500)).toBe(43500);
    expect(stirlingRefund(terms, due, 42500, 9625, 1000)).toMatchObject({
      manualReview: true,
      refundableAmountPence: 9625,
    });
  });
});

describe("Stirling gift terms", () => {
  it.each([42500, 91000])(
    "preserves the %i pence gift terms before and after redemption",
    (totalPaidPence) => {
      const gift = { code: retreatGiftCode(terms), totalPaidPence, refundedAmountPence: 0 };
      const snapshot = stirlingGiftTerms(gift.code, date);
      expect(snapshot).toMatchObject(terms);
      const saved = bookedStirlingTerms({
        giftPurchaseId: "gift",
        retreatDate: date,
        refundPolicySnapshotJson: snapshot,
      })!;
      for (const [when, minimum] of [
        ["2027-03-13T23:59:59.999Z", totalPaidPence / 4],
        ["2027-03-14T00:00:00Z", 0],
      ] as const) {
        const at = new Date(when);
        const result = stirlingGiftRefund(gift, date, at);
        expect(result).toMatchObject({ manualReview: true, refundableAmountPence: minimum });
        expect(stirlingRefund(saved, at, totalPaidPence, totalPaidPence, 0)).toEqual(result);
      }
    }
  );
  it("does not apply the exception to existing codes or another event", () => {
    expect(stirlingGiftTerms("GIFT-RT-00AE4FDD", date)).toBeUndefined();
    expect(stirlingGiftTerms(retreatGiftCode(terms), { externalDateId: "other" })).toBeUndefined();
    expect(retreatGiftCode(undefined)).toMatch(/^GIFT-RT-[0-9A-F]{8}$/);
  });
});
