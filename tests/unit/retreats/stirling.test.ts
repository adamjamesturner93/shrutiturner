import { depositCheckoutExpiry } from "@/lib/retreats/payment-window";
import { createElement } from "react";
import { render } from "@react-email/render";
import RetreatBookingEmail from "@/emails/retreat-booking";
import { describe, expect, it, vi } from "vitest";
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
  stirlingPolicy,
  stirlingRefund,
  stirlingTerms,
} from "@/lib/retreats/stirling";
import {
  buildRetreatInstalmentPlan,
  getRoomPriceDeposit,
  quoteRetreatAccommodation,
} from "@/lib/retreats/pricing";

const date = { externalDateId: stirlingDateId, startsAt: new Date("2027-06-11T14:00:00Z") };
const before = new Date("2027-01-15T12:00:00Z");
const terms = stirlingTerms(date, undefined, before)!;
// 8 March is before the clocks change, so UK time is GMT.
const last = new Date("2027-03-08T23:59:59.999Z");
const due = last;
const reviewed = "Shruti reviews other payments and later cancellations individually.";
// Exactly what bookings and gifts made before the deadlines were aligned have stored.
const oldTerms = {
  depositRefundThrough: "2027-03-13",
  basisPoints: 2500,
  refundDeadline: "13 March 2027",
  percentage: "25%",
  notice: `The 25% accommodation deposit is refundable if you cancel by the end of 13 March 2027 (UK time, 90 days before arrival). ${reviewed}`,
};

describe("Stirling cancellation and booking", () => {
  it("uses one deadline for this occurrence only, whatever its stored times", () => {
    const other = { ...date, externalDateId: "other" };
    expect(stirlingTerms(other)).toBeUndefined();
    expect(terms.balanceDueAt).toEqual(last);
    expect(terms.depositRefundThrough).toBe("2027-03-08");
    expect(
      stirlingTerms({ ...date, startsAt: new Date("2027-06-25") } as typeof date, undefined, before)
    ).toEqual(terms);
    const legacy = new Date("2027-04-16T14:00:00Z");
    expect(balanceDate(date, due, legacy)).toEqual(due);
    expect(balanceDate(other, due, legacy)).toEqual(legacy);
  });

  it("generates the published booking copy from the active terms", () => {
    expect(stirlingPaymentCopy(terms)).toMatchObject({
      choice: "Secure your place with a 25% deposit or pay in full when you book.",
      deadlines:
        "Your 25% accommodation deposit is refundable up to and including 8 March 2027, which is also when your remaining balance is due.",
      depositOption:
        "Reserve your place today and pay the remaining balance by 11:59pm UK time on 8 March 2027. Start a deposit payment before 11:29pm that evening.",
      payInFullOption: "Pay the full amount today, with no remaining balance.",
      balanceDeadline: "8 March 2027",
    });
    expect(publishedStirlingTerms).toEqual(terms);
    expect(stirlingPaymentCopy(undefined)).toBeUndefined();
    expect(stirlingPaymentCopy(stirlingTerms(date, 3000, before))?.deadlines).toContain(
      "Your 30% "
    );
  });

  it("never promises a paid-in-full booking more than its deposit", () => {
    expect(terms.paidInFullNotice).toContain("25% accommodation deposit within your payment");
    expect(terms.paidInFullNotice).toContain(reviewed);
    expect(terms.paidInFullNotice).not.toMatch(/remaining balance|full refund/i);
    const booking = { retreatDate: date, refundPolicySnapshotJson: { ...terms } };
    expect(bookedStirlingTerms({ ...booking, paymentStatus: "deposit_paid" })?.notice).toBe(
      terms.notice
    );
    expect(bookedStirlingTerms({ ...booking, paymentStatus: "paid_in_full" })?.notice).toBe(
      terms.paidInFullNotice
    );
  });

  it("allows 8 March 23:59 and reviews 9 March 00:00 UK time", () => {
    const refund = (at: string) => stirlingRefund(terms, new Date(at), 42500, 10625, 0);
    expect(refund("2027-03-08T23:59:00Z")).toMatchObject({
      manualReview: false,
      refundableAmountPence: 10625,
    });
    expect(refund("2027-03-09T00:00:00Z")).toMatchObject({
      manualReview: true,
      refundableAmountPence: 0,
    });
  });

  it("stops deposits 31 minutes early, so no deposit payment page outlives the deadline", () => {
    const at = (time: string) => stirlingTerms(date, undefined, new Date(time))!;
    expect(at("2027-03-08T23:28:59Z").fullPaymentOnly).toBe(false);
    for (const time of ["2027-03-08T23:29:00Z", "2027-03-08T23:59:59Z"]) {
      const terms = at(time);
      // The deposit part is still refundable that evening, so the dated promise stays.
      expect(terms).toMatchObject({ fullPaymentOnly: true, late: false });
      expect(terms.notice).toContain("refundable up to and including 8 March 2027");
      expect(terms.notice).not.toContain("remaining balance");
      expect(stirlingPaymentCopy(terms)?.choice).toBe("Pay in full when you book.");
      expect(retreatGiftCode(terms)).toMatch(/^GIFT-RT-S2-/);
    }
    const { balanceDueAt } = at("2027-03-08T23:28:59Z");
    const minutesOpen = (time: string) => {
      const now = new Date(time);
      vi.useFakeTimers({ now });
      const expiry = depositCheckoutExpiry(balanceDueAt, now);
      vi.useRealTimers();
      return expiry && (expiry * 1000 - now.getTime()) / 60_000;
    };
    expect(minutesOpen("2027-03-08T12:00:00Z")).toBe(31);
    // A slow request that began before the cut-off still closes by the deadline.
    expect(minutesOpen("2027-03-08T23:29:01Z")).toBeCloseTo(30 + 58 / 60, 3);
    expect(minutesOpen("2027-03-08T23:29:50Z")).toBeNull();
  });

  it("takes full payment only from 9 March, without offering a refund deadline that has passed", () => {
    const late = stirlingTerms(date, undefined, new Date("2027-03-09T00:00:00Z"))!;
    const notice =
      "Full payment is due when you book because the deposit deadline, 8 March 2027, has passed. Shruti reviews cancellations individually.";
    expect(late).toMatchObject({ fullPaymentOnly: true, notice, paidInFullNotice: notice });
    expect(stirlingPaymentCopy(late)).toMatchObject({
      choice: null,
      deadlines:
        "As we’re now closer to the retreat, full payment is due when you book. If you need to cancel, please get in touch and I’ll review your booking individually.",
    });
    const code = retreatGiftCode(late);
    expect(code).toMatch(/^GIFT-RT-S3-/);
    expect(stirlingGiftTerms(code, date)).toMatchObject({ notice, giftTermsVersion: 3 });
    const booked = bookedStirlingTerms({
      giftPurchaseId: "gift",
      paymentStatus: "paid_in_full",
      retreatDate: date,
      refundPolicySnapshotJson: stirlingGiftTerms(code, date),
    })!;
    expect(booked.notice).toBe(notice);
    expect(stirlingRefund(booked, new Date("2027-03-10"), 90000, 90000, 0)).toMatchObject({
      manualReview: true,
      refundableAmountPence: 0,
    });
  });

  it("publishes the deposit cut-off and the later balance and refund deadline", () => {
    expect(stirlingPolicy.split("\n\n")).toEqual([
      "To book with a 25% accommodation deposit, start your payment before 11:29pm UK time on 8 March 2027. From 11:29pm, new bookings must be paid in full.",
      "If you’ve paid a deposit, your remaining balance is due by 11:59pm UK time that evening. You can request a refund of the deposit up to the same time. If you’ve paid in full or bought a gift, this applies to the 25% deposit included in your payment.",
      "Shruti reviews other payments and later cancellations individually. The standard charges below don’t apply automatically to this retreat. Earlier bookings and gifts keep the dates and terms in their original confirmation.",
    ]);
  });

  it("keeps the terms agreed by existing bookings", () => {
    const booking = {
      retreatDate: { ...date, startsAt: new Date("2027-06-25") },
      paymentStatus: "paid_in_full",
      refundPolicySnapshotJson: oldTerms,
    };
    const saved = bookedStirlingTerms(booking)!;
    expect(saved).toEqual({
      depositRefundThrough: "2027-03-13",
      notice: oldTerms.notice,
      basisPoints: 2500,
    });
    expect(stirlingRefund(saved, new Date("2027-03-13T23:59:59Z"), 42500, 10625, 0)).toMatchObject({
      manualReview: false,
      refundableAmountPence: 10625,
    });
    expect(stirlingRefund(saved, new Date("2027-03-14T00:00Z"), 42500, 10625, 0).manualReview).toBe(
      true
    );
    expect(
      bookedStirlingTerms({
        ...booking,
        refundPolicySnapshotJson: {
          notice: oldTerms.notice,
          depositRefundThrough: oldTerms.depositRefundThrough,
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
          remainderDueDate: stirlingPaymentCopy(terms)!.balanceDeadline,
          refundNotes: paidInFull ? terms.paidInFullNotice : terms.notice,
          guestInstructions: registrationInstructions,
          paidInFull,
        })
      );
      expect(html).toContain("use the button in this email");
      expect(html).toContain("8 March 2027");
      expect(html.includes("remaining balance is due")).toBe(!paidInFull);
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
  it.each([
    ["new", retreatGiftCode(terms), 2, "2027-03-08", "2027-03-09"],
    ["existing", "GIFT-RT-S1-2027-03-13-2500-00AE4FDD", 1, "2027-03-13", "2027-03-14"],
  ] as const)(
    "applies the %s gift's own terms before and after redemption",
    (_, code, giftTermsVersion, lastDay, nextDay) => {
      for (const totalPaidPence of [42500, 91000]) {
        const gift = { code, totalPaidPence, refundedAmountPence: 0 };
        const snapshot = stirlingGiftTerms(code, date)!;
        expect(snapshot).toMatchObject({ giftTermsVersion, depositRefundThrough: lastDay });
        expect(snapshot.notice).toBe(
          giftTermsVersion === 1 ? oldTerms.notice : terms.paidInFullNotice
        );
        const saved = bookedStirlingTerms({
          giftPurchaseId: "gift",
          paymentStatus: "paid_in_full",
          retreatDate: date,
          refundPolicySnapshotJson: snapshot,
        })!;
        expect(saved.notice).toBe(snapshot.notice);
        for (const [when, minimum] of [
          [`${lastDay}T23:59:59.999Z`, totalPaidPence / 4],
          [`${nextDay}T00:00:00Z`, 0],
        ] as const) {
          const at = new Date(when);
          const result = stirlingGiftRefund(gift, date, at);
          expect(result).toMatchObject({ manualReview: true, refundableAmountPence: minimum });
          expect(stirlingRefund(saved, at, totalPaidPence, totalPaidPence, 0)).toEqual(result);
        }
      }
    }
  );
  it("does not apply the exception to existing codes or another event", () => {
    expect(stirlingGiftTerms("GIFT-RT-00AE4FDD", date)).toBeUndefined();
    expect(stirlingGiftTerms(retreatGiftCode(terms), { externalDateId: "other" })).toBeUndefined();
    expect(retreatGiftCode(undefined)).toMatch(/^GIFT-RT-[0-9A-F]{8}$/);
  });
});
