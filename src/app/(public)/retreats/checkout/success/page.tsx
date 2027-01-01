import { RefreshWhileWaiting } from "@/components/refresh-while-waiting";
import { AnalyticsPage } from "@/components/analytics/page";
import {
  formatRetreatDate,
  formatRetreatDateTimeRange,
  getWorkshopWhen,
} from "@/lib/retreats/presentation";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { CheckCircle2, Gift, UserRoundCheck } from "lucide-react";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/auth";
import { formatPayment, refundCopy } from "@/lib/retreats/payment-copy";
import { getRetreatCheckoutSuccessState } from "@/lib/retreats/checkout-success";

export const metadata: Metadata = {
  title: "Your booking",
  robots: { index: false, follow: false },
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  const sessionId = Array.isArray(params.session_id) ? params.session_id[0] : params.session_id;
  if (!sessionId) notFound();
  const state = await getRetreatCheckoutSuccessState(sessionId).catch(() => null);
  if (!state) notFound();
  const money = (pence: number) => formatPayment(pence, state.currency);
  const isGift = state.kind === "gift";
  const isFree = state.paidNowPence === 0;

  if (state.outcome === "awaiting_payment")
    return (
      <Notice
        heading="We’re waiting for your payment to be confirmed"
        paragraphs={["Please don’t pay again. We’ll email you as soon as we have an update."]}
      >
        <RefreshWhileWaiting
          checking="This page will update automatically for up to two minutes. You can close it at any time."
          stopped="We’re still waiting for your payment to be confirmed. You can close this page and wait for our email."
        />
      </Notice>
    );
  if (state.outcome === "checking")
    return (
      <Notice
        heading={`We’re checking your ${isGift ? "gift" : "booking"}`}
        paragraphs={[
          isFree
            ? `We’ve received your ${isGift ? "gift" : "booking"} request. There’s nothing to pay.`
            : "We’ve received your payment. Please don’t pay again.",
        ]}
      >
        <RefreshWhileWaiting
          checking="This page will update automatically for up to two minutes. You can close it at any time. We’ll email you with an update."
          stopped={`We’re still checking your ${isGift ? "gift" : "booking"}. You can close this page and wait for our email.`}
        />
      </Notice>
    );
  if (state.outcome === "payment_failed")
    return (
      <Notice
        heading="Your payment didn’t go through"
        paragraphs={[
          `${isGift ? "The recipient’s" : "Your"} place hasn’t been booked. You can try again or get in touch if you’d like help.`,
        ]}
        action={{ href: `/retreats/${state.eventSlug}`, label: "Try again" }}
      />
    );
  if (state.outcome === "not_confirmed") {
    const { returned } = state;
    const thing = isGift ? "gift" : "booking";
    return (
      <Notice
        heading={returned ? `Your ${thing} isn’t confirmed` : `Your ${thing} has been cancelled`}
        paragraphs={
          returned
            ? [
                returned.reason === "cancelled"
                  ? `Your ${thing} for ${state.title} had already been cancelled when we checked it.`
                  : `I’m sorry, there was no longer a place available when we checked your ${thing}.`,
                refundCopy(returned.refund, money(state.paidNowPence)),
              ]
            : [
                `Your ${thing} for ${state.title} is no longer active. Please check your email for the details, or get in touch if you’d like help.`,
              ]
        }
        action={{ href: "/retreats", label: "See retreats & workshops" }}
      />
    );
  }

  const session = await auth();
  const destination =
    state.kind === "booking" && state.isOnline && state.bookingId
      ? `/dashboard/retreats/${state.bookingId}/setup`
      : state.kind === "booking" && state.bookingId
        ? `/dashboard/retreats/${state.bookingId}`
        : "/dashboard/retreats";
  const loginHref = `/login?intent=online-workshop&email=${encodeURIComponent(state.email)}&redirect=${encodeURIComponent(destination)}`;

  return (
    <Layout footerVariant="utility">
      <AnalyticsPage path="/retreats/checkout/success" purchase={state.analyticsPurchase} />
      <main className="section-wash flex-1 px-4 py-14 md:py-20">
        <div className="marketing-panel mx-auto max-w-2xl rounded-4xl p-7 text-center md:p-10">
          {state.kind === "gift" ? (
            <Gift className="text-brand-accent mx-auto h-11 w-11" />
          ) : (
            <CheckCircle2 className="text-brand-accent mx-auto h-11 w-11" />
          )}
          <h1 className="mt-5 text-3xl md:text-4xl">
            {isFree ? `Your ${isGift ? "gift" : "booking"} is confirmed` : "Payment received"}
          </h1>
          <p className="text-muted-foreground mx-auto mt-4 max-w-xl leading-relaxed">
            Thanks {state.firstName}.{" "}
            {isFree
              ? "There’s nothing to pay. We’ll email you the details."
              : `Your payment for ${state.title} has been received. We’ll email your ${isGift ? "gift" : "booking"} confirmation.`}
          </p>
          <dl className="bg-secondary/20 mt-6 space-y-3 rounded-2xl p-5 text-left text-sm">
            <div>
              <dt className="text-muted-foreground">Your experience</dt>
              <dd className="font-medium">{state.title}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Date</dt>
              <dd>
                {state.isOnline
                  ? getWorkshopWhen(state.startsAt, state.endsAt, state.timezone).full
                  : formatRetreatDateTimeRange(state.startsAt, state.endsAt, state.timezone)}
              </dd>
            </div>
            {state.roomLabel ? (
              <div>
                <dt className="text-muted-foreground">Room / ticket</dt>
                <dd>{state.roomLabel}</dd>
              </div>
            ) : null}
            <div>
              <dt className="text-muted-foreground">Guests</dt>
              <dd>{state.guestCount}</dd>
            </div>
            {isFree ? null : (
              <div>
                <dt className="text-muted-foreground">Paid today</dt>
                <dd>{money(state.paidNowPence)}</dd>
              </div>
            )}
            {state.balancePence > 0 ? (
              <div>
                <dt className="text-muted-foreground">
                  Remaining balance
                  {state.balanceDueAt
                    ? ` due ${formatRetreatDate(state.balanceDueAt, state.timezone)}`
                    : ""}
                </dt>
                <dd>{money(state.balancePence)}</dd>
              </div>
            ) : null}
          </dl>
          <h2 className="mt-7 text-2xl">What happens next</h2>
          {state.kind === "gift" ? (
            <p className="text-muted-foreground mx-auto mt-3 max-w-xl text-sm leading-relaxed">
              {state.deliveryTarget === "buyer"
                ? "The gift email goes to you to pass on to the recipient."
                : "The gift email goes to the recipient."}{" "}
              The recipient claims their place and completes their own attendee details. Sign in
              with the purchase email to manage your gift.
            </p>
          ) : state.isOnline ? (
            <p className="text-muted-foreground mx-auto mt-3 max-w-xl text-sm leading-relaxed">
              Your next step is the short workshop setup for your date of birth, health profile and
              current agreements.
              {state.invitationDelivery ? (
                <>
                  {" "}
                  Each of you will need to complete your own registration details before the
                  workshop.{" "}
                  {state.invitationDelivery === "buyer"
                    ? `We’ll email you a link to share with ${state.secondGuestName}.`
                    : `We’ll email ${state.secondGuestName} their own invitation.`}
                </>
              ) : null}
            </p>
          ) : (
            <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
              Open your booking in My Studio to complete your health, access and emergency details.
              {state.guestCount > 1
                ? " Add or check your second guest’s email and send their registration invitation. Each guest completes their own details privately."
                : isFree
                  ? ""
                  : " Your place is paid for separately from these preparation steps."}
            </p>
          )}
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Button asChild>
              <Link href={session?.user?.id ? destination : loginHref}>
                <UserRoundCheck className="mr-2 h-4 w-4" />
                {session?.user?.id
                  ? state.kind === "gift"
                    ? "Manage your gift"
                    : state.guestCount > 1
                      ? "Manage guests and registration"
                      : "Complete your attendee details"
                  : "Sign in or create account"}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/contact">Get help</Link>
            </Button>
          </div>
        </div>
      </main>
    </Layout>
  );
}

/** A state with no place secured, so it offers no registration or gift management. */
function Notice({
  heading,
  paragraphs,
  action,
  children,
}: {
  heading: string;
  paragraphs: string[];
  action?: { href: string; label: string };
  children?: ReactNode;
}) {
  return (
    <Layout footerVariant="utility">
      <main className="section-wash flex-1 px-4 py-14 md:py-20">
        <div className="marketing-panel mx-auto max-w-2xl rounded-4xl p-7 text-center md:p-10">
          <h1 className="text-3xl md:text-4xl">{heading}</h1>
          {paragraphs.map((text) => (
            <p key={text} className="text-muted-foreground mx-auto mt-4 max-w-xl leading-relaxed">
              {text}
            </p>
          ))}
          {children}
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            {action ? (
              <Button asChild>
                <Link href={action.href}>{action.label}</Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link href="/contact">Get help</Link>
            </Button>
          </div>
        </div>
      </main>
    </Layout>
  );
}
