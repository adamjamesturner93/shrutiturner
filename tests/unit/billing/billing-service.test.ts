import { BillingEventStatus } from "@prisma/client";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const userFindUniqueMock = vi.fn();
const userUpdateMock = vi.fn();
const billingEventFindUniqueMock = vi.fn();
const billingEventCreateMock = vi.fn();
const billingEventUpdateMock = vi.fn();
const billingEventFindManyMock = vi.fn();
const billingEventCountMock = vi.fn();
const billingMetricDailyUpsertMock = vi.fn();
const membershipSubscriptionFindFirstMock = vi.fn();
const membershipSubscriptionFindManyMock = vi.fn();
const membershipSubscriptionCountMock = vi.fn();
const membershipSubscriptionUpdateMock = vi.fn();
const membershipSubscriptionCreateMock = vi.fn();
const creditLedgerEntryFindFirstMock = vi.fn();
const billingCatalogItemFindFirstMock = vi.fn();
const coachingApplicationFindFirstMock = vi.fn();
const coachingApplicationFindUniqueMock = vi.fn();
const coachingApplicationUpdateMock = vi.fn();
const coachingClientProfileFindUniqueMock = vi.fn();
const coachingClientProfileUpdateMock = vi.fn();
const coachingClientProfileUpsertMock = vi.fn();
const coachingClientProfileUpdateManyMock = vi.fn();
const coachingPackageChangeRequestFindFirstMock = vi.fn();
const coachingPackageChangeRequestUpdateMock = vi.fn();
const emailDeliveryFindFirstMock = vi.fn();
const dbTransactionMock = vi.fn();

const stripeCustomerCreateMock = vi.fn();
const stripeCheckoutSessionCreateMock = vi.fn();
const stripeCheckoutSessionListMock = vi.fn();
const stripeCheckoutSessionExpireMock = vi.fn();
const stripeCheckoutSessionRetrieveMock = vi.fn();
const stripeSubscriptionRetrieveMock = vi.fn();
const stripeSubscriptionListMock = vi.fn();
const stripeSubscriptionUpdateMock = vi.fn();
const getActiveCatalogItemMock = vi.fn();
const processGiftPurchaseCheckoutCompletedMock = vi.fn();
const processRetreatCheckoutCompletedMock = vi.fn();
const processGiftPurchaseCheckoutFailedMock = vi.fn();
const processRetreatCheckoutFailedMock = vi.fn();
const processStripeDisputeEventMock = vi.fn();
const sendPostmarkReactEmailMock = vi.fn();
const upsertCoachingSubscriptionProjectionMock = vi.fn();
const assertCurrentAcceptancesMock = vi.fn();

vi.mock("@/lib/env", () => ({
  getBaseSiteUrlFromEnv: () => "http://localhost:3000",
}));

vi.mock("@/lib/legal/acceptance-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/legal/acceptance-service")>();
  return {
    ...original,
    assertCurrentAcceptances: assertCurrentAcceptancesMock,
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: userFindUniqueMock,
      update: userUpdateMock,
    },
    billingEvent: {
      findUnique: billingEventFindUniqueMock,
      create: billingEventCreateMock,
      update: billingEventUpdateMock,
      findMany: billingEventFindManyMock,
      count: billingEventCountMock,
    },
    billingMetricDaily: {
      upsert: billingMetricDailyUpsertMock,
    },
    membershipSubscription: {
      findFirst: membershipSubscriptionFindFirstMock,
      findMany: membershipSubscriptionFindManyMock,
      count: membershipSubscriptionCountMock,
      update: membershipSubscriptionUpdateMock,
      create: membershipSubscriptionCreateMock,
    },
    creditLedgerEntry: {
      findFirst: creditLedgerEntryFindFirstMock,
    },
    billingCatalogItem: {
      findFirst: billingCatalogItemFindFirstMock,
    },
    coachingApplication: {
      findFirst: coachingApplicationFindFirstMock,
      findUnique: coachingApplicationFindUniqueMock,
      update: coachingApplicationUpdateMock,
    },
    coachingClientProfile: {
      findUnique: coachingClientProfileFindUniqueMock,
      update: coachingClientProfileUpdateMock,
      upsert: coachingClientProfileUpsertMock,
      updateMany: coachingClientProfileUpdateManyMock,
    },
    coachingPackageChangeRequest: {
      findFirst: coachingPackageChangeRequestFindFirstMock,
      update: coachingPackageChangeRequestUpdateMock,
    },
    emailDelivery: {
      findFirst: emailDeliveryFindFirstMock,
    },
    $transaction: dbTransactionMock,
  },
}));

vi.mock("@/lib/billing/stripe-client", () => ({
  getStripeClient: () => ({
    customers: {
      create: stripeCustomerCreateMock,
    },
    checkout: {
      sessions: {
        create: stripeCheckoutSessionCreateMock,
        list: stripeCheckoutSessionListMock,
        expire: stripeCheckoutSessionExpireMock,
        retrieve: stripeCheckoutSessionRetrieveMock,
      },
    },
    subscriptions: {
      retrieve: stripeSubscriptionRetrieveMock,
      list: stripeSubscriptionListMock,
      update: stripeSubscriptionUpdateMock,
    },
  }),
}));

vi.mock("@/lib/billing/catalog-service", () => ({
  getActiveCatalogItem: getActiveCatalogItemMock,
}));

vi.mock("@/lib/postmark/client", () => ({
  getNotificationInbox: () => "shruti@example.com",
  sendPostmarkReactEmail: sendPostmarkReactEmailMock,
}));

vi.mock("@/lib/gifts/service", () => ({
  processGiftPurchaseCheckoutCompleted: processGiftPurchaseCheckoutCompletedMock,
  processGiftPurchaseCheckoutFailed: processGiftPurchaseCheckoutFailedMock,
}));

vi.mock("@/lib/retreats/service", () => ({
  processRetreatCheckoutCompleted: processRetreatCheckoutCompletedMock,
  processRetreatCheckoutFailed: processRetreatCheckoutFailedMock,
}));

vi.mock("@/lib/billing/dispute-service", () => ({
  processStripeDisputeEvent: processStripeDisputeEventMock,
}));

vi.mock("@/lib/billing/coaching-subscription-projection", () => ({
  upsertCoachingSubscriptionProjection: upsertCoachingSubscriptionProjectionMock,
}));

const {
  createCoachingCheckoutSession,
  confirmCoachingPackageChangeRequest,
  processStripeWebhookEvent,
  scheduleCoachingCancellationAfterNextPayment,
  stopCoachingRenewalAtCurrentPeriodEnd,
} = await import("@/lib/billing/billing-service");

function event(input: { id: string; type: string; object: Record<string, unknown> }) {
  return {
    id: input.id,
    type: input.type,
    data: {
      object: input.object,
    },
  } as unknown as Stripe.Event;
}

function mockMetricRecomputeDefaults() {
  billingEventFindManyMock.mockResolvedValue([]);
  billingEventCountMock.mockResolvedValue(0);
  membershipSubscriptionFindManyMock.mockResolvedValue([]);
  membershipSubscriptionCountMock.mockResolvedValue(0);
  billingMetricDailyUpsertMock.mockResolvedValue({});
}

describe("billing-service Stripe integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertCurrentAcceptancesMock.mockResolvedValue([]);

    getActiveCatalogItemMock.mockResolvedValue({
      stripePriceId: "price_membership_monthly",
      unitAmountPence: 3500,
      currency: "GBP",
    });
    emailDeliveryFindFirstMock.mockResolvedValue(null);
    stripeCustomerCreateMock.mockResolvedValue({ id: "cus_new" });
    stripeCheckoutSessionCreateMock.mockResolvedValue({
      id: "cs_membership",
      url: "https://checkout.stripe.com/session",
    });
    stripeSubscriptionRetrieveMock.mockResolvedValue({
      id: "sub_123",
      status: "active",
      current_period_end: 1770000000,
      cancel_at: null,
      cancel_at_period_end: false,
      items: {
        data: [{ price: { id: "price_membership_monthly" } }],
      },
    });
    stripeSubscriptionListMock.mockResolvedValue({ data: [] });
    stripeCheckoutSessionListMock.mockResolvedValue({ data: [] });
    stripeCheckoutSessionExpireMock.mockResolvedValue({ status: "expired" });
    stripeSubscriptionUpdateMock.mockResolvedValue({
      id: "sub_123",
      cancel_at: 1772582400,
    });
    userFindUniqueMock.mockResolvedValue({
      id: "user_123",
      email: "taylor@example.com",
      name: "Taylor Member",
      stripeCustomerId: null,
    });
    userUpdateMock.mockResolvedValue({});
    billingEventCreateMock.mockResolvedValue({ id: "billing_event_123" });
    billingEventUpdateMock.mockResolvedValue({});
    creditLedgerEntryFindFirstMock.mockResolvedValue(null);
    processGiftPurchaseCheckoutCompletedMock.mockResolvedValue(false);
    processRetreatCheckoutCompletedMock.mockResolvedValue(false);
    membershipSubscriptionUpdateMock.mockResolvedValue({ id: "membership_123" });
    membershipSubscriptionCreateMock.mockResolvedValue({ id: "membership_123" });
    coachingApplicationFindFirstMock.mockResolvedValue({
      id: "application_123",
      userId: "user_123",
      tier: "coaching",
      status: "approved",
      answersJson: { offerKey: "one_to_one_coaching" },
      approvedAt: new Date("2026-05-01T10:00:00.000Z"),
    });
    coachingApplicationFindUniqueMock.mockResolvedValue({
      id: "application_123",
      userId: "user_123",
      applicantFirstName: "Taylor",
      applicantLastName: "Member",
      applicantEmail: "taylor@example.com",
      tier: "coaching",
      status: "approved",
      answersJson: { offerKey: "one_to_one_coaching" },
      approvedAt: new Date("2026-05-01T10:00:00.000Z"),
    });
    coachingApplicationUpdateMock.mockResolvedValue({ id: "application_123" });
    coachingClientProfileFindUniqueMock.mockResolvedValue(null);
    coachingClientProfileUpdateMock.mockResolvedValue({ id: "profile_123" });
    coachingClientProfileUpsertMock.mockResolvedValue({ id: "profile_123" });
    coachingClientProfileUpdateManyMock.mockResolvedValue({ count: 0 });
    coachingPackageChangeRequestFindFirstMock.mockResolvedValue(null);
    coachingPackageChangeRequestUpdateMock.mockResolvedValue({ id: "change_123" });
    sendPostmarkReactEmailMock.mockResolvedValue({ id: "email_123" });
    dbTransactionMock.mockImplementation(async (callback) =>
      callback({
        $queryRaw: vi.fn(),
        coachingApplication: { update: coachingApplicationUpdateMock },
        coachingClientProfile: {
          update: coachingClientProfileUpdateMock,
          upsert: coachingClientProfileUpsertMock,
        },
        coachingPackageChangeRequest: { update: coachingPackageChangeRequestUpdateMock },
        user: { update: userUpdateMock },
      })
    );
    upsertCoachingSubscriptionProjectionMock.mockResolvedValue(true);
    billingCatalogItemFindFirstMock.mockResolvedValue({ key: "membership_movewell_monthly" });
    mockMetricRecomputeDefaults();
  });

  it("creates coaching checkout for an approved linked application", async () => {
    getActiveCatalogItemMock.mockResolvedValueOnce({
      stripePriceId: "price_coaching_1_1",
      unitAmountPence: 18000,
      currency: "GBP",
    });

    const result = await createCoachingCheckoutSession("user_123", "application_123");

    expect(result.checkoutUrl).toBe("https://checkout.stripe.com/session");
    expect(assertCurrentAcceptancesMock).toHaveBeenCalledWith("user_123", [
      { type: "terms", surface: "coaching_checkout" },
      { type: "health_waiver", surface: "coaching_checkout" },
      { type: "coaching_agreement", surface: "coaching_checkout" },
    ]);
    expect(stripeCheckoutSessionCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "subscription",
        customer: "cus_new",
        success_url:
          "http://localhost:3000/dashboard/coaching?checkout=success&session_id={CHECKOUT_SESSION_ID}",
        cancel_url: "http://localhost:3000/dashboard/coaching?checkout=cancelled",
        line_items: [{ price: "price_coaching_1_1", quantity: 1 }],
        metadata: expect.objectContaining({
          userId: "user_123",
          kind: "coaching",
          applicationId: "application_123",
          offerKey: "one_to_one_coaching",
        }),
      })
    );
  });

  it("closes an earlier coaching payment page before opening another", async () => {
    stripeCheckoutSessionListMock.mockResolvedValue({
      data: [
        { id: "cs_first_tab", metadata: { kind: "coaching" } },
        { id: "cs_retreat", metadata: { kind: "retreat_instalment" } },
      ],
    });
    await createCoachingCheckoutSession("user_123", "application_123");
    expect(stripeCheckoutSessionExpireMock.mock.calls).toEqual([["cs_first_tab"]]);
    expect(stripeCheckoutSessionExpireMock.mock.invocationCallOrder[0]).toBeLessThan(
      stripeCheckoutSessionCreateMock.mock.invocationCallOrder[0]
    );
  });

  it("does not open a second payment page while the first is being paid", async () => {
    stripeCheckoutSessionListMock.mockResolvedValue({
      data: [{ id: "cs_first_tab", metadata: { kind: "coaching" } }],
    });
    stripeCheckoutSessionExpireMock.mockRejectedValue(new Error("not open"));
    stripeCheckoutSessionRetrieveMock.mockResolvedValue({ status: "complete" });
    await expect(createCoachingCheckoutSession("user_123", "application_123")).rejects.toThrow(
      "COACHING_PAYMENT_PROCESSING"
    );
    expect(stripeCheckoutSessionCreateMock).not.toHaveBeenCalled();
  });

  it.each([
    ["active", true],
    ["past_due", true],
    ["canceled", false],
  ])("treats a %s coaching subscription as already paying: %s", async (status, blocked) => {
    stripeSubscriptionListMock.mockResolvedValue({
      data: [
        {
          status,
          metadata: { coachingOfferKey: "one_to_one_coaching" },
          items: { data: [{ price: { id: "price_from_last_year" } }] },
        },
      ],
    });
    const checkout = createCoachingCheckoutSession("user_123", "application_123");
    if (blocked) await expect(checkout).rejects.toThrow("COACHING_ALREADY_SUBSCRIBED");
    else await expect(checkout).resolves.toMatchObject({ sessionId: "cs_membership" });
  });

  it("creates an idempotent Stripe checkout when a pro-bono client starts paid billing", async () => {
    const billingStartsAt = new Date("2027-01-15T00:00:00.000Z");
    coachingPackageChangeRequestFindFirstMock.mockResolvedValueOnce({
      id: "change_paid_start",
      userId: "user_123",
      profileId: "profile_123",
      requestType: "paid_start",
      toOfferKey: "guided_training_plan",
      effectiveMode: "immediate",
      billingStartsAt,
      profile: {
        id: "profile_123",
        applicationId: "application_123",
        billingArrangement: "pro_bono",
        stripeSubscriptionId: null,
      },
    });
    getActiveCatalogItemMock.mockResolvedValueOnce({
      stripePriceId: "price_guided_training",
      unitAmountPence: 12000,
      currency: "GBP",
    });

    const result = await confirmCoachingPackageChangeRequest("user_123", "change_paid_start");

    expect(result).toEqual(
      expect.objectContaining({
        checkoutUrl: "https://checkout.stripe.com/session",
        packageChangeRequestId: "change_paid_start",
        offerKey: "guided_training_plan",
        billingStartsAt: billingStartsAt.toISOString(),
      })
    );
    expect(stripeCheckoutSessionCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "subscription",
        line_items: [{ price: "price_guided_training", quantity: 1 }],
        metadata: expect.objectContaining({
          coachingPaidStartRequestId: "change_paid_start",
          coachingBillingStartsAt: billingStartsAt.toISOString(),
        }),
        subscription_data: expect.objectContaining({
          trial_end: Math.floor(billingStartsAt.getTime() / 1000),
        }),
      }),
      { idempotencyKey: "coaching-paid-start-change_paid_start" }
    );
    expect(coachingPackageChangeRequestUpdateMock).toHaveBeenCalledWith({
      where: { id: "change_paid_start" },
      data: { clientConfirmedAt: expect.any(Date) },
    });
  });

  it("schedules coaching cancellation after the next coaching payment period", async () => {
    userFindUniqueMock.mockResolvedValueOnce({
      stripeCustomerId: "cus_existing",
    });
    getActiveCatalogItemMock.mockImplementation(async (key: string) => ({
      stripePriceId:
        key === "coaching_one_to_one_coaching_monthly" ? "price_coaching_1_1" : `price_${key}`,
      unitAmountPence: 18000,
      currency: "GBP",
    }));
    stripeSubscriptionListMock.mockResolvedValue({
      data: [
        {
          id: "sub_coaching",
          status: "active",
          current_period_end: 1772323200,
          metadata: { existing: "kept" },
          items: {
            data: [
              {
                price: {
                  id: "price_coaching_1_1",
                  recurring: { interval: "month", interval_count: 1 },
                },
              },
            ],
          },
        } as unknown as Stripe.Subscription,
      ],
    });
    stripeSubscriptionUpdateMock.mockResolvedValue({
      id: "sub_coaching",
      cancel_at: 1775001600,
    });

    const result = await scheduleCoachingCancellationAfterNextPayment("user_123");

    expect(stripeSubscriptionListMock).toHaveBeenCalledWith({
      customer: "cus_existing",
      status: "all",
      limit: 100,
    });
    expect(stripeSubscriptionUpdateMock).toHaveBeenCalledWith(
      "sub_coaching",
      expect.objectContaining({
        cancel_at: 1775001600,
        metadata: expect.objectContaining({
          existing: "kept",
          cancellationPolicy: "next_payment_final",
        }),
      })
    );
    expect(coachingClientProfileUpdateManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user_123" },
        data: expect.objectContaining({
          stripeSubscriptionId: "sub_coaching",
          billingFinalPaymentAt: new Date("2026-03-01T00:00:00.000Z"),
          billingEndsAt: new Date("2026-04-01T00:00:00.000Z"),
        }),
      })
    );
    expect(sendPostmarkReactEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "shruti@example.com",
        tag: "coaching-cancellation-scheduled",
      })
    );
    expect(result).toEqual({
      subscriptionId: "sub_coaching",
      nextPaymentAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-04-01T00:00:00.000Z",
    });
  });

  it("stops future coaching payments while preserving the paid access period", async () => {
    userFindUniqueMock.mockResolvedValueOnce({ stripeCustomerId: "cus_existing" });
    getActiveCatalogItemMock.mockImplementation(async (key: string) => ({
      stripePriceId:
        key === "coaching_one_to_one_coaching_monthly" ? "price_coaching_1_1" : `price_${key}`,
      unitAmountPence: 18000,
      currency: "GBP",
    }));
    stripeSubscriptionListMock.mockResolvedValue({
      data: [
        {
          id: "sub_coaching",
          status: "active",
          current_period_end: 1772323200,
          metadata: { existing: "kept" },
          items: { data: [{ price: { id: "price_coaching_1_1" } }] },
        } as unknown as Stripe.Subscription,
      ],
    });
    stripeSubscriptionUpdateMock.mockResolvedValue({
      id: "sub_coaching",
      status: "active",
      cancel_at_period_end: true,
      current_period_end: 1772323200,
      items: { data: [{ price: { id: "price_coaching_1_1" } }] },
    });

    const result = await stopCoachingRenewalAtCurrentPeriodEnd("user_123");

    expect(stripeSubscriptionUpdateMock).toHaveBeenCalledWith(
      "sub_coaching",
      expect.objectContaining({
        cancel_at_period_end: true,
        metadata: expect.objectContaining({
          existing: "kept",
          cancellationPolicy: "end_current_period",
          coachingFinalPaymentAt: "",
        }),
      })
    );
    expect(coachingClientProfileUpdateManyMock).toHaveBeenCalledWith({
      where: { userId: "user_123" },
      data: expect.objectContaining({
        stripeSubscriptionId: "sub_coaching",
        billingFinalPaymentAt: null,
        billingEndsAt: new Date("2026-03-01T00:00:00.000Z"),
      }),
    });
    expect(sendPostmarkReactEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "taylor@example.com",
        tag: "coaching-cancellation-client",
      })
    );
    expect(result).toEqual({
      subscriptionId: "sub_coaching",
      endsAt: "2026-03-01T00:00:00.000Z",
    });
  });

  it("does not reprocess a webhook event already marked as processed", async () => {
    billingEventFindUniqueMock.mockResolvedValue({
      id: "billing_event_123",
      status: BillingEventStatus.processed,
    });

    await expect(
      processStripeWebhookEvent(event({ id: "evt_seen", type: "invoice.paid", object: {} }))
    ).resolves.toEqual({ idempotent: true });

    expect(billingEventCreateMock).not.toHaveBeenCalled();
    expect(billingEventUpdateMock).not.toHaveBeenCalled();
  });

  it("links a Stripe customer to a user from customer metadata", async () => {
    billingEventFindUniqueMock.mockResolvedValue(null);
    userFindUniqueMock
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "user_123", name: null, stripeCustomerId: null });

    await processStripeWebhookEvent(
      event({
        id: "evt_customer_created",
        type: "customer.created",
        object: {
          id: "cus_123",
          email: "taylor@example.com",
          name: "Taylor Member",
          metadata: { userId: "user_123" },
        },
      })
    );

    expect(userUpdateMock).toHaveBeenCalledWith({
      where: { id: "user_123" },
      data: {
        stripeCustomerId: "cus_123",
        name: "Taylor Member",
      },
    });
    expect(billingEventUpdateMock).toHaveBeenLastCalledWith({
      where: { providerEventId: "evt_customer_created", processingToken: expect.any(String) },
      data: {
        status: BillingEventStatus.processed,
        processedAt: expect.any(Date),
        metricsPending: true,
        processingToken: null,
        processingUntil: null,
      },
    });
  });

  it("clears a stale Stripe customer id when Stripe deletes the customer", async () => {
    billingEventFindUniqueMock.mockResolvedValue(null);
    userFindUniqueMock
      .mockResolvedValueOnce({ id: "user_123" })
      .mockResolvedValueOnce({ id: "user_123" });

    await processStripeWebhookEvent(
      event({
        id: "evt_customer_deleted",
        type: "customer.deleted",
        object: {
          id: "cus_123",
          deleted: true,
        },
      })
    );

    expect(userUpdateMock).toHaveBeenCalledWith({
      where: { id: "user_123" },
      data: { stripeCustomerId: null },
    });
  });

  it("keeps a future paid-start checkout pro bono until its first paid invoice", async () => {
    const billingStartsAt = new Date("2027-01-15T00:00:00.000Z");
    billingEventFindUniqueMock.mockResolvedValue(null);
    coachingPackageChangeRequestFindFirstMock.mockResolvedValueOnce({
      id: "change_paid_start",
      userId: "user_123",
      profileId: "profile_123",
      requestType: "paid_start",
      billingStartsAt,
      clientConfirmedAt: new Date("2026-08-08T10:00:00.000Z"),
      profile: { id: "profile_123" },
    });

    await processStripeWebhookEvent(
      event({
        id: "evt_paid_start_checkout",
        type: "checkout.session.completed",
        object: {
          id: "cs_paid_start",
          amount_total: 0,
          subscription: "sub_paid_start",
          metadata: {
            userId: "user_123",
            kind: "coaching",
            applicationId: "application_123",
            offerKey: "guided_training_plan",
            tier: "coached_plan",
            coachingPaidStartRequestId: "change_paid_start",
            coachingBillingStartsAt: billingStartsAt.toISOString(),
          },
        },
      })
    );

    expect(coachingClientProfileUpdateMock).toHaveBeenCalledWith({
      where: { id: "profile_123" },
      data: expect.objectContaining({
        applicationId: "application_123",
        tier: "coached_plan",
        billingArrangement: "pro_bono",
        billingStartsAt,
        stripeSubscriptionId: "sub_paid_start",
      }),
    });
    expect(coachingPackageChangeRequestUpdateMock).toHaveBeenCalledWith({
      where: { id: "change_paid_start" },
      data: expect.objectContaining({
        status: "applied",
        stripeSubscriptionId: "sub_paid_start",
      }),
    });
    expect(upsertCoachingSubscriptionProjectionMock).toHaveBeenCalledTimes(1);
    expect(sendPostmarkReactEmailMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ tag: "coaching-payment-received" })
    );
  });

  it("does not activate paid coaching from a zero-value setup invoice", async () => {
    billingEventFindUniqueMock.mockResolvedValue(null);
    membershipSubscriptionFindFirstMock.mockResolvedValue(null);
    billingCatalogItemFindFirstMock.mockResolvedValue(null);

    await processStripeWebhookEvent(
      event({
        id: "evt_paid_start_zero_invoice",
        type: "invoice.paid",
        object: {
          id: "in_paid_start_zero",
          customer: "cus_123",
          amount_paid: 0,
          metadata: {},
          lines: { data: [{ price: { id: "price_guided_training" } }] },
          subscription: "sub_paid_start",
        },
      })
    );

    expect(coachingClientProfileUpdateManyMock).not.toHaveBeenCalled();
    expect(sendPostmarkReactEmailMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ tag: "coaching-payment-received" })
    );
  });

  it("activates paid coaching and notifies Shruti after the first paid invoice", async () => {
    billingEventFindUniqueMock.mockResolvedValue(null);
    membershipSubscriptionFindFirstMock.mockResolvedValue(null);
    billingCatalogItemFindFirstMock.mockResolvedValue(null);
    coachingClientProfileUpdateManyMock.mockResolvedValueOnce({ count: 1 });
    coachingClientProfileFindUniqueMock.mockResolvedValue({
      id: "profile_123",
      tier: "coached_plan",
      user: {
        id: "user_123",
        email: "taylor@example.com",
        firstName: "Taylor",
        lastName: "Member",
        name: "Taylor Member",
      },
      application: {
        id: "application_123",
        recommendedOfferKey: "guided_training_plan",
      },
      packageChangeRequests: [{ toOfferKey: "guided_training_plan" }],
    });

    await processStripeWebhookEvent(
      event({
        id: "evt_paid_start_first_payment",
        type: "invoice.paid",
        object: {
          id: "in_paid_start_first_payment",
          customer: "cus_123",
          amount_paid: 12000,
          currency: "gbp",
          hosted_invoice_url: "https://invoice.stripe.com/in_paid_start_first_payment",
          metadata: {},
          lines: { data: [{ price: { id: "price_guided_training" } }] },
          subscription: "sub_paid_start",
        },
      })
    );

    expect(coachingClientProfileUpdateManyMock).toHaveBeenCalledWith({
      where: {
        stripeSubscriptionId: "sub_paid_start",
        billingArrangement: "pro_bono",
        billingStartsAt: { lte: expect.any(Date) },
      },
      data: { billingArrangement: "paid", billingStartsAt: null },
    });
    expect(sendPostmarkReactEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "taylor@example.com",
        subject: "Your Weekly Support payment is confirmed",
        tag: "coaching-payment-confirmation",
      })
    );
    expect(sendPostmarkReactEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "shruti@example.com",
        subject: "Coaching payment received: Taylor Member",
        tag: "coaching-payment-received",
      })
    );
  });

  it.each([
    [
      "checkout.session.completed",
      { id: "cs_old", metadata: { userId: "user_123", kind: "credits" } },
    ],
    ["invoice.payment_failed", { id: "in_old", customer: "cus_123" }],
    ["customer.subscription.deleted", { id: "sub_old", customer: "cus_123", items: { data: [] } }],
  ])("records %s for a retired class offer without changing anything", async (type, object) => {
    billingEventFindUniqueMock.mockResolvedValue(null);

    await processStripeWebhookEvent(event({ id: "evt_old", type, object }));

    expect(billingEventUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: BillingEventStatus.processed }),
      })
    );
    expect(membershipSubscriptionUpdateMock).not.toHaveBeenCalled();
    expect(coachingClientProfileUpdateMock).not.toHaveBeenCalled();
    expect(coachingClientProfileUpsertMock).not.toHaveBeenCalled();
  });

  it("waits for a delayed payment before giving anything", async () => {
    billingEventFindUniqueMock.mockResolvedValue(null);
    const send = (type: string, payment_status: string) =>
      processStripeWebhookEvent(
        event({
          id: `evt_${type}`,
          type,
          object: {
            id: "cs_delayed",
            mode: "payment",
            payment_status,
            metadata: { userId: "user_123", kind: "retreat" },
          },
        })
      );
    await send("checkout.session.completed", "unpaid");
    expect(processRetreatCheckoutCompletedMock).not.toHaveBeenCalled();
    await send("checkout.session.async_payment_failed", "unpaid");
    expect(processRetreatCheckoutFailedMock).toHaveBeenCalledTimes(1);
    expect(processGiftPurchaseCheckoutFailedMock).toHaveBeenCalledTimes(1);
    await send("checkout.session.async_payment_succeeded", "paid");
    expect(processRetreatCheckoutCompletedMock).toHaveBeenCalledTimes(1);
    expect(processGiftPurchaseCheckoutCompletedMock).toHaveBeenCalledTimes(1);
  });

  it("converts an approved coaching application after coaching checkout payment", async () => {
    billingEventFindUniqueMock.mockResolvedValue(null);
    membershipSubscriptionFindFirstMock.mockResolvedValue(null);

    await processStripeWebhookEvent(
      event({
        id: "evt_coaching_checkout",
        type: "checkout.session.completed",
        object: {
          id: "cs_coaching",
          amount_total: 18000,
          subscription: "sub_coaching",
          metadata: {
            userId: "user_123",
            kind: "coaching",
            applicationId: "application_123",
            offerKey: "one_to_one_coaching",
            tier: "coaching",
          },
        },
      })
    );

    expect(coachingApplicationUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "application_123" },
        data: expect.objectContaining({ status: "converted" }),
      })
    );
    expect(coachingClientProfileUpsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user_123" },
        create: expect.objectContaining({
          userId: "user_123",
          applicationId: "application_123",
          status: "onboarding",
          stripeSubscriptionId: "sub_coaching",
        }),
      })
    );
    expect(sendPostmarkReactEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "shruti@example.com",
        subject: "Coaching payment received: Taylor Member",
        tag: "coaching-payment-received",
      })
    );
    expect(userUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "user_123" },
        data: { isCoachingClient: true },
      })
    );
    expect(membershipSubscriptionCreateMock).not.toHaveBeenCalled();
  });
});
