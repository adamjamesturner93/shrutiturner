"use client";
import { EducationalBookingNotes } from "@/components/educational-booking-notes";
import { RetreatTicketChoices } from "@/components/retreat-ticket-choices";
import { track } from "@/lib/analytics/client";
import { trackSelectedTicket, trackStartedCheckout } from "@/lib/analytics/conversions";
import { isPrivateRoom } from "@/lib/retreats/room-choice";
import { AnalyticsPage } from "@/components/analytics/page";
import { selectedRoomSummary } from "@/lib/retreats/room-choice";
import { RetreatRoomChoices } from "@/components/retreat-room-choices";

import Link from "next/link";
import { ImageWithFallback } from "@/components/figma/ImageWithFallback";
import { getRetreatCardImageSrc, getRetreatCardImagePosition } from "@/lib/retreats/images";
import { useRouter, useSearchParams } from "next/navigation";
import { signOut } from "next-auth/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BedDouble,
  Calendar,
  Check,
  Gift,
  Mail,
  Minus,
  MonitorPlay,
  Plus,
  ShieldCheck,
  Ticket,
  Users,
} from "lucide-react";
import { Layout } from "@/components/layout";
import { RetreatBedPreference } from "@/components/retreat-bed-preference";
import {
  getBedPreferenceLabel,
  requiresBedPreference,
  type BedPreference,
} from "@/lib/retreats/bed-preference";
import { SEO } from "@/components/seo";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/auth-context";
import { CURRENT_TERMS_VERSION } from "@/data/legal-documents";
import {
  getEffectiveRetreatRatePricePence,
  getRoomPriceDeposit,
  isRetreatEarlyBirdActive,
  type RetreatRatePlanInput,
} from "@/lib/retreats/pricing";
import {
  formatRetreatDate,
  formatRetreatDateTimeRange,
  getOnlineCancellationNote,
  getWorkshopWhen,
  getBookableRates,
  getSelectableRates,
} from "@/lib/retreats/presentation";
import type { RetreatCombinedContent, RetreatRoomOptionContent } from "@/lib/content/types";
import { useI18n } from "@/lib/use-i18n";
import { LegalAcceptanceChecklist } from "@/components/legal-acceptance-checklist";
import type { AcceptanceRequirementState } from "@/lib/legal/acceptance-service";

function formatMoney(pence: number, currency = "GBP") {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: pence % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(pence / 100);
}

function getDepositAmountForPricePence(
  roomOption: RetreatRoomOptionContent,
  totalPricePence: number
) {
  return getRoomPriceDeposit(roomOption, totalPricePence);
}

function getRoomRatePlans(roomOption: RetreatRoomOptionContent) {
  if (roomOption.ratePlans && roomOption.ratePlans.length > 0) {
    return [...roomOption.ratePlans].sort((a, b) => a.guestCount - b.guestCount);
  }
  return [
    {
      guestCount: roomOption.guestsIncluded,
      totalPricePence: roomOption.normalPricePence,
      earlyBirdPricePence: roomOption.earlyBirdPricePence,
      currency: "GBP",
    },
  ];
}

function getDefaultGuestCount(roomOption: RetreatRoomOptionContent | null | undefined) {
  if (!roomOption) return 1;
  return getRoomRatePlans(roomOption)[0]?.guestCount || 1;
}

const bookingNextSteps =
  "Once you've booked, you'll receive a confirmation email with your next steps. Each guest will complete their own health and participation information securely before the event.";
const talkNextSteps =
  "Once you've booked, you'll receive a confirmation email with your next steps. There's no exercise, so nobody needs to share any health information.";
function getGuestCountLabel(guestCount: number, mode: "self" | "gift") {
  if (mode === "self")
    return guestCount === 1 ? "Just me" : guestCount === 2 ? "Two people" : guestCount + " people";
  return `${guestCount} ${guestCount === 1 ? "guest" : "guests"}`;
}

function getEarlyBirdSavingPence(ratePlan: RetreatRatePlanInput) {
  if (
    !isRetreatEarlyBirdActive({
      earlyBirdPricePence: ratePlan.earlyBirdPricePence,
      earlyBirdEndsAt: ratePlan.earlyBirdEndsAt,
      totalPricePence: ratePlan.totalPricePence,
    })
  ) {
    return 0;
  }
  return Math.max(ratePlan.totalPricePence - getEffectiveRetreatRatePricePence(ratePlan), 0);
}

function getDefaultRoomOptionId(date: RetreatCombinedContent["dates"][number] | null | undefined) {
  if (!date) return "";
  return (
    date.roomOptions.find((option) => !option.isWaitlistOnly && option.availableSpots > 0)?.id ||
    date.roomOptions[0]?.id ||
    ""
  );
}

// function getRoomAvailabilityLabel(roomOption: RetreatRoomOptionContent) {
//   if (roomOption.isWaitlistOnly) return "Waitlist only";
//   if (roomOption.availableSpots <= 0) return "Sold out";
//   return `${roomOption.availableSpots} ${roomOption.availableSpots === 1 ? "place" : "places"} left`;
// }

function getRoomGuestLabel(roomOption: RetreatRoomOptionContent) {
  const ratePlans = getRoomRatePlans(roomOption);
  if (ratePlans.length > 1) return "Choose guest count";
  return roomOption.guestsIncluded > 1
    ? `Includes ${roomOption.guestsIncluded} guests`
    : "For one guest";
}

export function RetreatCheckoutPage({
  retreat,
  initialTermsRequirement = null,
  termsVersion = CURRENT_TERMS_VERSION,
}: {
  retreat?: RetreatCombinedContent | null;
  initialTermsRequirement?: AcceptanceRequirementState | null;
  termsVersion?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { fmtDate } = useI18n();
  const { user, refreshAccountProfile } = useAuth();

  const queryDateId = searchParams.get("date");
  const queryRoomId = searchParams.get("room");
  const queryGuestCount = Number(searchParams.get("guests") || "");
  const queryPayment = searchParams.get("pay") === "full" ? "pay_in_full" : "deposit";
  const checkoutState = searchParams.get("checkout");
  const isGiftDefault = searchParams.get("gift") === "1";

  const [purchaseMode, setPurchaseMode] = useState<"self" | "gift">(
    isGiftDefault ? "gift" : "self"
  );
  const [paymentOption, setPaymentOption] = useState<"deposit" | "pay_in_full">(queryPayment);
  const invalidQueryDate = Boolean(
    queryDateId && !retreat?.dates.some((date) => date.id === queryDateId)
  );
  const [selectedDateId, setSelectedDateId] = useState(
    invalidQueryDate ? "" : queryDateId || retreat?.dates[0]?.id || ""
  );
  const [roomChoicesExpanded, setRoomChoicesExpanded] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState(queryRoomId || "");
  const [bedPreference, setBedPreference] = useState<BedPreference>(
    searchParams.get("beds") === "twin" ? "twin" : "double"
  );
  const [chosenGuestCount, setSelectedGuestCount] = useState(
    Number.isFinite(queryGuestCount) && queryGuestCount > 0 ? Math.trunc(queryGuestCount) : 1
  );
  const querySelectionKey = JSON.stringify([
    queryDateId,
    queryRoomId,
    queryGuestCount,
    searchParams.get("beds"),
    isGiftDefault,
    queryPayment,
  ]);
  const [lastQuerySelectionKey, setLastQuerySelectionKey] = useState(querySelectionKey);
  if (lastQuerySelectionKey !== querySelectionKey) {
    setLastQuerySelectionKey(querySelectionKey);
    setSelectedDateId(invalidQueryDate ? "" : queryDateId || retreat?.dates[0]?.id || "");
    setSelectedRoomId(queryRoomId || "");
    setSelectedGuestCount(
      Number.isFinite(queryGuestCount) && queryGuestCount > 0 ? Math.trunc(queryGuestCount) : 1
    );
    setBedPreference(searchParams.get("beds") === "twin" ? "twin" : "double");
    setPurchaseMode(isGiftDefault ? "gift" : "self");
    setPaymentOption(queryPayment);
    setRoomChoicesExpanded(false);
  }
  const [addonQuantities, setAddonQuantities] = useState<Record<string, number>>({});
  const [error, setError] = useState(
    invalidQueryDate
      ? "That event date is no longer available. Choose a current date before continuing."
      : ""
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [termsState, setTermsState] = useState(initialTermsRequirement);
  const [formData, setFormData] = useState({
    purchaserFirstName: "",
    purchaserLastName: "",
    purchaserEmail: "",
    bookingForAnotherAttendee: false,
    attendeeFirstName: "",
    attendeeLastName: "",
    attendeeEmail: "",
    guestTwoFirstName: "",
    guestTwoLastName: "",
    guestTwoEmail: "",
    agreedToTerms: false,
    recipientFirstName: "",
    recipientLastName: "",
    recipientEmail: "",
    recipientMessage: "",
    deliveryTarget: "recipient" as "recipient" | "buyer",
    invitationDelivery: "recipient" as "recipient" | "buyer",
  });

  const prefilledUserId = useRef("");

  useEffect(() => {
    if (!retreat) return;
    if (invalidQueryDate && !selectedDateId) return;
    const nextDateId =
      retreat.dates.find((date) => date.id === selectedDateId)?.id || retreat.dates[0]?.id || "";
    if (nextDateId !== selectedDateId) {
      setSelectedDateId(nextDateId);
    }
  }, [invalidQueryDate, retreat, selectedDateId]);

  const selectedDate = useMemo(
    () => retreat?.dates.find((date) => date.id === selectedDateId) || null,
    [retreat, selectedDateId]
  );

  useEffect(() => {
    if (!selectedDate || selectedDate.eventKind === "residential_retreat") return;
    const validRoom = selectedDate.roomOptions.find((option) => option.id === selectedRoomId);
    if (!validRoom) {
      const nextRoomId = getDefaultRoomOptionId(selectedDate);
      const nextRoom =
        selectedDate.roomOptions.find((roomOption) => roomOption.id === nextRoomId) ||
        selectedDate.roomOptions[0] ||
        null;
      setSelectedRoomId(nextRoomId);
      setSelectedGuestCount(getDefaultGuestCount(nextRoom));
    }
  }, [selectedDate, selectedRoomId]);

  useEffect(() => {
    if (!selectedDate || purchaseMode === "gift") {
      setAddonQuantities({});
      return;
    }

    const availableAddons = new Map(
      selectedDate.addons
        .filter((addon) => !addon.requiresTimeSlot)
        .map((addon) => [addon.id, addon.availableQuantity])
    );
    setAddonQuantities((current) =>
      Object.fromEntries(
        Object.entries(current)
          .filter(([addonId]) => availableAddons.has(addonId))
          .map(([addonId, quantity]) => {
            const availableQuantity = availableAddons.get(addonId);
            return [
              addonId,
              Math.max(
                0,
                Math.min(quantity, availableQuantity === null ? quantity : availableQuantity)
              ),
            ];
          })
          .filter(([, quantity]) => Number(quantity) > 0)
      )
    );
  }, [purchaseMode, selectedDate]);

  // Back from Stripe without paying: give the place back, then show what is available now.
  const cancelledHold = checkoutState === "cancelled" ? searchParams.get("hold") : null;
  const retreatSlug = retreat?.slug;
  useEffect(() => {
    if (!cancelledHold || !retreatSlug) return;
    let active = true;
    void (async () => {
      const release = () =>
        fetch(`/api/retreats/${retreatSlug}/checkout/release`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hold: cancelledHold }),
        }).then(
          (response) => response.ok,
          () => false
        );
      // Try once more after a brief fault. Otherwise the place stays held until the payment window ends.
      if (!(await release()) && active) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (active) await release();
      }
      if (!active) return;
      const params = new URLSearchParams(window.location.search);
      params.delete("hold");
      router.replace(`/retreats/${retreatSlug}/checkout?${params}`, { scroll: false });
      router.refresh();
    })();
    return () => {
      active = false;
    };
  }, [cancelledHold, retreatSlug, router]);

  useEffect(() => {
    // Once only, so a detail the buyer clears stays clear.
    if (!user || prefilledUserId.current === user.id) return;
    prefilledUserId.current = user.id;
    setFormData((current) => ({
      ...current,
      purchaserFirstName: current.purchaserFirstName || user.firstName || "",
      purchaserLastName: current.purchaserLastName || user.lastName || "",
      purchaserEmail: current.purchaserEmail || user.email || "",
      attendeeFirstName: current.attendeeFirstName || user.firstName || "",
      attendeeLastName: current.attendeeLastName || user.lastName || "",
      attendeeEmail: current.attendeeEmail || user.email || "",
    }));
  }, [user]);

  const selectedRoom =
    selectedDate?.roomOptions.find((option) => option.id === selectedRoomId) ||
    (selectedDate?.eventKind === "residential_retreat" ? null : selectedDate?.roomOptions[0]) ||
    null;
  const selectedRoomRatePlans = useMemo(
    () =>
      selectedRoom
        ? getSelectableRates(selectedDate, selectedRoom).filter(
            (rate) =>
              selectedDate?.eventKind !== "online_workshop" ||
              rate.guestCount === 1 ||
              purchaseMode === "self"
          )
        : [],
    [selectedRoom, selectedDate, purchaseMode]
  );
  const selectedRatePlan =
    selectedRoomRatePlans.find((ratePlan) => ratePlan.guestCount === chosenGuestCount) ||
    selectedRoomRatePlans[0] ||
    null;

  // Keep the buyer's choice, so a pair is still a pair once their held places are free again.
  const selectedGuestCount = selectedRatePlan?.guestCount ?? chosenGuestCount;

  if (!retreat) {
    return (
      <Layout>
        <SEO title="Retreat Checkout" noIndex />
        <section className="section-wash min-h-[calc(100dvh-4rem)] px-4 py-10 md:py-14">
          <div className="container mx-auto flex min-h-[calc(100dvh-12rem)] max-w-3xl items-center">
            <div className="marketing-panel w-full rounded-4xl px-6 py-10 text-center md:px-10">
              <h1 className="text-3xl md:text-4xl">Retreat not found</h1>
              <p className="text-muted-foreground mt-4">This retreat is no longer available.</p>
              <Button asChild className="mt-6">
                <Link href="/retreats">View retreats</Link>
              </Button>
            </div>
          </div>
        </section>
      </Layout>
    );
  }

  const selectedEventKind =
    selectedDate?.eventKind ||
    (retreat.deliveryMode === "online_live" || retreat.deliveryMode === "online_on_demand"
      ? "online_workshop"
      : "residential_retreat");
  const isOnlineExperience = selectedEventKind === "online_workshop";
  const requiresAccommodation = selectedEventKind === "residential_retreat";
  const requiresPracticalRegistration =
    requiresAccommodation || selectedEventKind === "day_retreat";
  // The buyer of a pair can pass on the link themselves, so we don't ask for their guest's email.
  const sharesInvitation =
    isOnlineExperience && selectedGuestCount > 1 && formData.invitationDelivery === "buyer";
  const checkoutPath = `/retreats/${retreat.slug}/checkout${
    selectedDate
      ? `?${new URLSearchParams({
          date: selectedDate.id,
          ...(selectedRoom ? { room: selectedRoom.id, guests: String(selectedGuestCount) } : {}),
          ...(selectedRoom && requiresBedPreference(selectedRoom, selectedGuestCount)
            ? { beds: bedPreference }
            : {}),
          ...(paymentOption === "pay_in_full" ? { pay: "full" } : {}),
          ...(purchaseMode === "gift" ? { gift: "1" } : {}),
        })}`
      : ""
  }`;
  const showRoomChoices =
    !selectedRoom ||
    (selectedDate?.roomOptions.length || 0) > 1 ||
    (requiresAccommodation && selectedRoomRatePlans.length > 1);
  const isSimpleCheckout = !requiresAccommodation;
  const isTalk = selectedDate?.educational?.includesExercise === false;
  const nextSteps = isTalk ? talkNextSteps : bookingNextSteps;
  const experienceLabel = selectedEventKind.includes("workshop") ? "workshop" : "retreat";
  const optionLabel = requiresAccommodation ? "room" : "ticket";
  const describeDate = (date: { startDate: string; endDate: string; timezone?: string }) =>
    isOnlineExperience
      ? getWorkshopWhen(date.startDate, date.endDate, date.timezone).full
      : formatRetreatDateTimeRange(date.startDate, date.endDate, date.timezone);
  const totalPricePence = selectedRatePlan?.totalPricePence ?? selectedRoom?.normalPricePence ?? 0;
  const effectiveTotalPricePence = selectedRatePlan
    ? getEffectiveRetreatRatePricePence(selectedRatePlan)
    : totalPricePence;
  const depositAmountPence = selectedRoom
    ? getDepositAmountForPricePence(selectedRoom, effectiveTotalPricePence)
    : 0;
  // Closed or full dates, and more guests than there are places, can't go to payment.
  const bookableSelection = Boolean(
    selectedDate &&
    selectedRoom &&
    getBookableRates(selectedDate, selectedRoom).some(
      (rate) => rate.guestCount === selectedGuestCount
    )
  );
  const paymentCopy = purchaseMode === "self" ? selectedDate?.paymentCopy : undefined;
  const balanceDueLabel =
    paymentCopy?.balanceDeadline ??
    (selectedDate?.balanceDueAt
      ? formatRetreatDate(selectedDate.balanceDueAt, selectedDate.timezone || "Europe/London")
      : null);
  const requiresFullPayment =
    selectedDate?.paymentPolicy === "full_payment" ||
    (effectiveTotalPricePence > 0 && depositAmountPence >= effectiveTotalPricePence);
  const effectivePaymentOption =
    purchaseMode === "gift" || requiresFullPayment ? "pay_in_full" : paymentOption;
  const payInFullTotalPence = effectiveTotalPricePence;
  const isPayingInFull = effectivePaymentOption === "pay_in_full";
  const selectableAddons = (selectedDate?.addons || []).filter(
    (addon) =>
      !addon.requiresTimeSlot && (addon.availableQuantity === null || addon.availableQuantity > 0)
  );
  const selectedAddons = selectableAddons
    .map((addon) => ({ addon, quantity: addonQuantities[addon.id] || 0 }))
    .filter((selection) => selection.quantity > 0);
  const addonTotalPence = selectedAddons.reduce(
    (total, selection) => total + selection.addon.pricePence * selection.quantity,
    0
  );
  const dueTodayPence =
    (isPayingInFull ? payInFullTotalPence : depositAmountPence) + addonTotalPence;
  const depositBalanceAmountPence = Math.max(effectiveTotalPricePence - depositAmountPence, 0);
  const balanceAmountPence = isPayingInFull ? 0 : depositBalanceAmountPence;
  const termsSatisfied = Boolean(termsState ? termsState.isCurrent : formData.agreedToTerms);

  const purchaserFirstName = formData.purchaserFirstName;
  const purchaserLastName = formData.purchaserLastName;
  const purchaserEmail = formData.purchaserEmail;
  const bookingForAnotherAttendee =
    requiresPracticalRegistration && formData.bookingForAnotherAttendee;
  const attendeeFirstName = bookingForAnotherAttendee
    ? formData.attendeeFirstName
    : purchaserFirstName;
  const attendeeLastName = bookingForAnotherAttendee
    ? formData.attendeeLastName
    : purchaserLastName;
  const attendeeEmail = bookingForAnotherAttendee ? formData.attendeeEmail : purchaserEmail;

  const handleSubmit = async (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    setError("");
    setIsSubmitting(true);

    if (!selectedDate || !selectedRoom) {
      setError(`Please choose a ${experienceLabel} date and ${optionLabel} before continuing.`);
      setIsSubmitting(false);
      return;
    }

    if (!bookableSelection) {
      setError(`That ${optionLabel} is no longer available.`);
      setIsSubmitting(false);
      return;
    }

    if (purchaseMode === "self") {
      if (!termsSatisfied) {
        setError("Please complete the required agreements before continuing.");
        setIsSubmitting(false);
        return;
      }

      if (bookingForAnotherAttendee) {
        if (!attendeeFirstName.trim() || !attendeeLastName.trim() || !attendeeEmail.trim()) {
          setError("Please complete the attendee details before continuing.");
          setIsSubmitting(false);
          return;
        }
      }

      if (selectedGuestCount > 1) {
        const hasAnySecondGuestDetails = [
          formData.guestTwoFirstName,
          formData.guestTwoLastName,
          formData.guestTwoEmail,
        ].some((value) => value.trim().length > 0);

        if (
          (isOnlineExperience || hasAnySecondGuestDetails) &&
          (!formData.guestTwoFirstName.trim() ||
            !formData.guestTwoLastName.trim() ||
            (!sharesInvitation && !formData.guestTwoEmail.trim()))
        ) {
          setError(
            isOnlineExperience
              ? sharesInvitation
                ? "Enter your second guest’s first and last name."
                : "Enter your second guest’s first name, last name and email."
              : "Complete the second guest's name and email, or leave this section blank and add their details later."
          );
          setIsSubmitting(false);
          return;
        }
      }
    } else if (
      !formData.recipientFirstName.trim() ||
      !formData.recipientLastName.trim() ||
      !formData.recipientEmail.trim()
    ) {
      setError("Please complete the gift recipient details before continuing.");
      setIsSubmitting(false);
      return;
    } else if (!termsSatisfied) {
      setError("Please accept the purchase terms before continuing.");
      setIsSubmitting(false);
      return;
    }
    if (purchaseMode === "gift" && !termsSatisfied) {
      setError("Please agree to the current Terms & Conditions before buying this gift.");
      setIsSubmitting(false);
      return;
    }

    try {
      const response = await fetch(`/api/retreats/${retreat.slug}/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          retreatDateId: selectedDate.id,
          roomOptionId: selectedRoom.id,
          guestCount: selectedGuestCount,
          bedPreference: requiresBedPreference(selectedRoom, selectedGuestCount)
            ? bedPreference
            : undefined,
          addons: selectedAddons.map(({ addon, quantity }) => ({
            addonId: addon.id,
            quantity,
          })),
          purchaseMode,
          paymentOption: effectivePaymentOption,
          purchaserFirstName,
          purchaserLastName,
          purchaserEmail,
          attendeeFirstName,
          attendeeLastName,
          attendeeEmail,
          guestTwoFirstName: formData.guestTwoFirstName,
          guestTwoLastName: formData.guestTwoLastName,
          guestTwoEmail: sharesInvitation ? "" : formData.guestTwoEmail,
          acceptedTermsVersion: termsState?.currentVersion || termsVersion,
          recipientFirstName: formData.recipientFirstName,
          recipientLastName: formData.recipientLastName,
          recipientEmail: formData.recipientEmail,
          recipientMessage: formData.recipientMessage,
          deliveryTarget:
            purchaseMode === "gift" ? formData.deliveryTarget : formData.invitationDelivery,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        checkoutUrl?: string;
        analyticsAmountPence?: number | null;
        analyticsCheckoutKey?: string;
        message?: string;
        code?: string;
        requiredAcceptances?: AcceptanceRequirementState[];
      } | null;
      if (!response.ok || !payload?.checkoutUrl) {
        if (
          response.status === 409 &&
          payload?.code === "LEGAL_ACCEPTANCE_REQUIRED" &&
          Array.isArray(payload.requiredAcceptances)
        ) {
          const currentTerms = payload.requiredAcceptances.find((item) => item.type === "terms");
          if (currentTerms) setTermsState(currentTerms);
          throw new Error(
            "The terms changed while this page was open. Please review the updated agreement below."
          );
        }
        if (
          response.status === 409 &&
          payload?.code === "GUEST_LEGAL_ACCEPTANCE_REFRESH_REQUIRED"
        ) {
          throw new Error(
            payload.message ||
              "The retreat legal agreements have changed. Refresh this page and review the latest versions before continuing."
          );
        }
        if (response.status === 401 && payload?.code === "SESSION_INVALID") {
          const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          await signOut({ redirect: false }).catch(() => null);
          router.push(`/login?redirect=${encodeURIComponent(returnTo)}`);
          return;
        }
        throw new Error(payload?.message || "Failed to start checkout.");
      }

      trackStartedCheckout({
        slug: retreat.slug,
        kind: retreat.experienceType,
        amountPence: payload.analyticsAmountPence,
        checkoutKey: payload.analyticsCheckoutKey,
      });
      window.location.assign(payload.checkoutUrl);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to start checkout.");
      setIsSubmitting(false);
    }
  };

  const termsChecklist = termsState ? (
    <LegalAcceptanceChecklist
      acceptances={[termsState]}
      surface={purchaseMode === "gift" ? "retreat_gift_checkout" : "retreat_checkout"}
      busy={isSubmitting}
      actionLabel="Save agreement"
      onAccepted={async () => {
        setTermsState((current) =>
          current ? { ...current, isCurrent: true, staleReason: null } : current
        );
        setError("");
        await refreshAccountProfile();
      }}
    />
  ) : null;

  return (
    <Layout>
      <AnalyticsPage path={`/retreats/${retreat.slug}/checkout`} />
      <SEO
        title={`Book ${retreat.title} - Shruti Turner`}
        description={`Select your ${experienceLabel} date and ${optionLabel} for ${retreat.title}.`}
        canonicalUrl={`https://shrutiturner.co.uk/retreats/${retreat.slug}/checkout`}
        noIndex
      />

      <section className="marketing-grid text-brand-white overflow-hidden px-4 py-5 md:py-6">
        <div className="container mx-auto max-w-6xl">
          <Link
            href={`/retreats/${retreat.slug}${selectedDate ? `?date=${encodeURIComponent(selectedDate.id)}` : ""}`}
            className="text-brand-accent-light inline-flex items-center gap-2 text-sm hover:underline"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to {experienceLabel} details
          </Link>

          <div className="mt-3">
            <div>
              <h1 className="text-2xl leading-tight md:text-3xl">
                {purchaseMode === "gift"
                  ? "Give someone a little time for themselves."
                  : selectedEventKind.includes("workshop")
                    ? "Your workshop booking"
                    : selectedDate?.paymentCopy && selectedDate.venueName
                      ? `Your weekend at ${selectedDate.venueName}`
                      : "Your retreat booking"}
              </h1>
              <p className="text-brand-white/80 mt-2 max-w-2xl text-base">
                {purchaseMode === "gift"
                  ? "Choose how you'd like to send your gift. Your recipient can complete their own registration details when they redeem it."
                  : "Here's what you're booking."}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="section-wash px-4 py-5 md:py-6">
        <div
          className={`container mx-auto grid gap-8 ${isSimpleCheckout ? "max-w-5xl" : "max-w-6xl lg:grid-cols-[1.05fr_0.95fr]"}`}
        >
          {!isSimpleCheckout ? (
            <aside aria-label="Booking summary" className="lg:col-start-2 lg:row-start-1">
              <div className="sticky top-24 rounded-[1.75rem] border p-6 shadow-sm">
                <p className="text-brand-accent text-sm tracking-[0.16em] uppercase">
                  Booking summary
                </p>
                <ImageWithFallback
                  src={getRetreatCardImageSrc(retreat)}
                  alt={retreat.imageAlt || retreat.title}
                  className="mt-4 aspect-16/7 w-full rounded-xl object-cover"
                  preload
                  fetchPriority="high"
                  sizes="(max-width: 1024px) 100vw, 440px"
                  style={{
                    objectPosition: getRetreatCardImagePosition(
                      getRetreatCardImageSrc(retreat),
                      retreat.imageFocalPoint
                    ),
                  }}
                />
                <h2 className="mt-3 text-2xl">{retreat.title}</h2>

                <div className="mt-6 space-y-4 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-muted-foreground">Date</span>
                    <span className="max-w-56 text-right">
                      {selectedDate ? describeDate(selectedDate) : "Select a date"}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-muted-foreground">
                      {optionLabel === "ticket" ? "Ticket" : "Room"}
                    </span>
                    <span className="max-w-56 text-right">
                      {selectedRoom
                        ? requiresAccommodation
                          ? selectedRoomSummary(selectedRoom, selectedGuestCount, bedPreference)
                              .label
                          : isOnlineExperience && selectedGuestCount === 2
                            ? `2 tickets · ${formatMoney(effectiveTotalPricePence, retreat.currency)} total`
                            : selectedRoom.label
                        : `Select a ${optionLabel}`}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-muted-foreground">Guests</span>
                    <span>
                      {selectedRoom ? getGuestCountLabel(selectedGuestCount, purchaseMode) : "TBC"}
                    </span>
                  </div>
                  {requiresAccommodation && selectedRoom ? (
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-muted-foreground">Bed arrangement</span>
                      <span>
                        {selectedRoom
                          ? selectedRoomSummary(selectedRoom, selectedGuestCount, bedPreference)
                              .bedLabel
                          : getBedPreferenceLabel(bedPreference)}
                      </span>
                    </div>
                  ) : null}
                  {selectedAddons.length > 0 ? (
                    <div className="border-t pt-4">
                      <p className="text-muted-foreground mb-2">Optional extras</p>
                      <div className="space-y-2">
                        {selectedAddons.map(({ addon, quantity }) => (
                          <div key={addon.id} className="flex items-start justify-between gap-3">
                            <span>
                              {addon.name} × {quantity}
                            </span>
                            <span>{formatMoney(addon.pricePence * quantity, addon.currency)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>

                {selectedRoom ? (
                  <>
                    <div className="bg-secondary/20 mt-6 rounded-[1.25rem] border p-4">
                      <div className="mb-4 flex items-center justify-between gap-4 border-b pb-4">
                        <span>{paymentCopy ? "Total cost" : "Total"}</span>
                        <span className="text-xl font-semibold">
                          {formatMoney(
                            purchaseMode === "gift"
                              ? payInFullTotalPence
                              : dueTodayPence + balanceAmountPence,
                            retreat.currency
                          )}
                        </span>
                      </div>
                      {purchaseMode === "gift" ? (
                        <>
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-muted-foreground">Due today</span>
                            <span className="text-xl">
                              {formatMoney(payInFullTotalPence, retreat.currency)}
                            </span>
                          </div>
                          <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                            Gift bookings are paid in full and reserve the selected room and dates
                            for your recipient.
                          </p>
                          {selectedDate?.paymentCopy && (
                            <>
                              <p className="mt-3 text-sm">
                                {selectedDate.paymentCopy.paidInFullNotice}
                              </p>
                              <Link
                                className="text-brand-accent underline"
                                href={`/retreats/${retreat.slug}?date=${encodeURIComponent(selectedDate.id)}#cancellation`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Cancellation arrangements
                                <span className="sr-only"> (opens in a new tab)</span>
                              </Link>
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          {(!paymentCopy || requiresFullPayment) && selectedDate?.refundNotes && (
                            <p className="mb-3 text-sm">{selectedDate.refundNotes}</p>
                          )}
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-muted-foreground">Due today</span>
                            <span className="text-xl">
                              {formatMoney(dueTodayPence, retreat.currency)}
                            </span>
                          </div>
                          {paymentCopy ? (
                            <div className="mt-3 space-y-3">
                              <div className="flex flex-wrap justify-between gap-x-3">
                                <span>Remaining balance</span>
                                <span>{formatMoney(balanceAmountPence, retreat.currency)}</span>
                              </div>
                              {!isPayingInFull && (
                                <div className="flex flex-wrap justify-between gap-x-3">
                                  <span>Balance due</span>
                                  <span>{paymentCopy.balanceDeadline}</span>
                                </div>
                              )}
                              <Link
                                href={`/retreats/${retreat.slug}?date=${encodeURIComponent(selectedDate.id)}#cancellation`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-brand-accent inline-block underline underline-offset-4"
                              >
                                Cancellation arrangements
                                <span className="sr-only"> (opens in a new tab)</span>
                              </Link>
                            </div>
                          ) : isPayingInFull ? (
                            <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                              This pays the {experienceLabel} balance in full.
                            </p>
                          ) : (
                            <>
                              <div className="mt-3 flex items-center justify-between gap-4">
                                <span className="text-muted-foreground">
                                  {balanceDueLabel
                                    ? `Balance due ${balanceDueLabel}`
                                    : "Balance later"}
                                </span>
                                <span>{formatMoney(balanceAmountPence, retreat.currency)}</span>
                              </div>
                              <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                                Pay the balance
                                {balanceDueLabel ? ` by ${balanceDueLabel}` : " later"} from your My
                                Studio account or the secure link sent by email.
                              </p>
                            </>
                          )}
                        </>
                      )}
                    </div>

                    <div className="mt-6 space-y-3 text-sm">
                      <div className="flex items-start gap-3 rounded-xl border p-4">
                        <ShieldCheck className="text-brand-accent mt-0.5 h-5 w-5 shrink-0" />
                        <p className="text-muted-foreground leading-relaxed">
                          {purchaseMode === "gift"
                            ? "The recipient completes their own registration details securely when they redeem the gift."
                            : paymentCopy
                              ? nextSteps
                              : requiresPracticalRegistration
                                ? "Each attendee completes their own health, access and emergency details securely in My Studio after payment."
                                : "Your booking and access details stay together in your account."}
                        </p>
                      </div>
                      <div className="flex items-start gap-3 rounded-xl border p-4">
                        <AlertCircle className="text-brand-accent mt-0.5 h-5 w-5 shrink-0" />
                        <p className="text-muted-foreground leading-relaxed">
                          {isOnlineExperience
                            ? "Please contact Shruti before booking if you have accessibility or online access questions."
                            : requiresAccommodation
                              ? "Please contact Shruti before booking if you have accessibility questions about the venue or room set-up."
                              : "Please contact Shruti before booking if you have accessibility questions about the venue or event."}
                        </p>
                      </div>
                    </div>
                  </>
                ) : null}

                <div className="text-muted-foreground mt-6 border-t pt-6 text-sm">
                  <p>
                    {experienceLabel === "workshop" ? "Workshop" : "Retreat"}:{" "}
                    {selectedDate?.location || retreat.location}
                    {selectedDate ? ` · ${fmtDate(selectedDate.startDate)}` : ""}
                  </p>
                </div>
              </div>
            </aside>
          ) : null}
          <div className="space-y-4 lg:col-start-1 lg:row-start-1">
            {checkoutState === "success" ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                {purchaseMode === "gift"
                  ? "Payment received. The gift email is on its way."
                  : requiresFullPayment || paymentCopy
                    ? "Payment received. Your booking confirmation has been sent by email."
                    : "Your deposit has been received. A confirmation and balance payment link have been sent to your email."}
              </div>
            ) : null}
            {checkoutState === "cancelled" ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                Checkout was cancelled and you haven’t been charged. Check your selections and enter
                your details again when you’re ready.
              </div>
            ) : null}
            {error ? (
              <div
                className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
                role="alert"
              >
                {error}
              </div>
            ) : null}
            {!user && !isOnlineExperience ? (
              <div className="border-brand-accent/20 bg-brand-accent/5 rounded-[1.25rem] border p-4 text-sm">
                <p className="font-medium">Already have a My Studio account?</p>
                <p className="text-muted-foreground mt-1">
                  Sign in before entering your details so this {experienceLabel} is linked to your
                  account immediately.
                </p>
                <Button asChild variant="outline" size="sm" className="mt-3">
                  <Link
                    href={`/login?intent=online-workshop&redirect=${encodeURIComponent(checkoutPath)}`}
                  >
                    Sign in first
                  </Link>
                </Button>
              </div>
            ) : null}

            <div
              className={
                isSimpleCheckout
                  ? ""
                  : "border-brand-dark/10 bg-background rounded-3xl border p-6 shadow-[0_18px_40px_rgba(46,31,51,0.05)]"
              }
            >
              <div className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  variant={purchaseMode === "self" ? "default" : "outline"}
                  aria-pressed={purchaseMode === "self"}
                  onClick={() => setPurchaseMode("self")}
                >
                  Booking for me
                </Button>
                <Button
                  type="button"
                  variant={purchaseMode === "gift" ? "default" : "outline"}
                  aria-pressed={purchaseMode === "gift"}
                  onClick={() => setPurchaseMode("gift")}
                >
                  Buy as a gift
                </Button>
              </div>
            </div>

            <form
              onSubmit={handleSubmit}
              className={
                isSimpleCheckout
                  ? "grid items-start gap-3 lg:grid-cols-[0.85fr_1.15fr] lg:*:col-start-2 lg:[&>section]:col-start-1 lg:[&>section]:row-span-5 lg:[&>section]:row-start-1"
                  : "space-y-4"
              }
            >
              {isSimpleCheckout && selectedDate && selectedRoom ? (
                <section
                  className="marketing-panel space-y-3 rounded-3xl p-4 sm:p-5"
                  aria-labelledby="workshop-booking-summary"
                >
                  <h2 id="workshop-booking-summary" className="text-2xl">
                    {retreat.title}
                  </h2>
                  <p>{describeDate(selectedDate)}</p>
                  <p className="text-muted-foreground">
                    {isOnlineExperience
                      ? selectedDate.educational
                        ? "Live online"
                        : selectedDate.isRecorded === false
                          ? "Live online · This workshop won't be recorded."
                          : selectedDate.isRecorded
                            ? "Live online · This workshop may be recorded."
                            : "Live online"
                      : selectedDate.location || retreat.location}
                  </p>
                  {selectedDate.educational ? (
                    <EducationalBookingNotes details={selectedDate.educational} />
                  ) : null}
                  <p className="text-2xl font-semibold">
                    {formatMoney(dueTodayPence, retreat.currency)}
                  </p>
                  {isOnlineExperience && retreat.dates.length > 1 ? (
                    <details>
                      <summary className="cursor-pointer text-sm underline focus-visible:outline-2">
                        Change date
                      </summary>
                      <Label htmlFor="checkout-date" className="mt-3 block">
                        Workshop date
                      </Label>
                      <select
                        id="checkout-date"
                        className="bg-background mt-2 h-11 w-full rounded-md border px-2 text-sm"
                        value={selectedDate.id}
                        onChange={(event) => {
                          setSelectedDateId(event.target.value);
                          setError("");
                          const params = new URLSearchParams(searchParams.toString());
                          params.set("date", event.target.value);
                          params.delete("room");
                          router.replace(
                            `/retreats/${retreat.slug}/checkout?${params.toString()}`,
                            { scroll: false }
                          );
                        }}
                      >
                        {retreat.dates.map((date) => (
                          <option key={date.id} value={date.id}>
                            {describeDate(date)}
                          </option>
                        ))}
                      </select>
                    </details>
                  ) : null}
                  {!user ? (
                    <p className="text-sm">
                      No account needed to pay. Already booked with us?{" "}
                      <Link
                        className="underline"
                        href={`/login?redirect=${encodeURIComponent(checkoutPath)}`}
                      >
                        Sign in to fill in your details
                      </Link>
                      .
                    </p>
                  ) : null}
                  {isOnlineExperience && purchaseMode === "self" ? (
                    <p className="text-muted-foreground border-t pt-3 text-sm">
                      {isTalk
                        ? "After payment, sign in or create your My Studio account, where you'll join the workshop."
                        : "After payment, sign in or create your My Studio account and complete your date of birth, health profile and current workshop agreements before joining."}
                    </p>
                  ) : null}
                </section>
              ) : null}
              {(!isOnlineExperience && retreat.dates.length > 1) || !selectedDate ? (
                <div className="marketing-panel rounded-3xl p-4 sm:p-5">
                  <h2 className="text-2xl">Choose your date</h2>
                  <div className="mt-4 grid gap-4">
                    {retreat.dates.map((date) => {
                      const isSelected = date.id === selectedDate?.id;
                      return (
                        <button
                          key={date.id}
                          type="button"
                          aria-pressed={isSelected}
                          className={`rounded-[1.25rem] border p-4 text-left transition-colors ${
                            isSelected
                              ? "border-brand-accent bg-brand-accent/5"
                              : "hover:bg-secondary/20"
                          }`}
                          onClick={() => {
                            setSelectedDateId(date.id);
                            setError("");
                            const params = new URLSearchParams(searchParams.toString());
                            params.set("date", date.id);
                            params.delete("room");
                            router.replace(
                              `/retreats/${retreat.slug}/checkout?${params.toString()}`,
                              {
                                scroll: false,
                              }
                            );
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-lg">{describeDate(date)}</p>
                              <p className="text-muted-foreground mt-1 text-sm">
                                Limited to {date.totalSpaces} places
                              </p>
                            </div>
                            <Calendar className="text-brand-accent h-5 w-5" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {showRoomChoices ? (
                <div className="marketing-panel rounded-3xl p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-2xl">
                      {selectedRoom && !roomChoicesExpanded
                        ? `Your selected ${optionLabel}`
                        : `Choose your ${optionLabel}`}
                    </h2>
                    {selectedRoom && (selectedDate?.roomOptions.length || 0) > 1 ? (
                      <Button
                        type="button"
                        variant="outline"
                        aria-expanded={roomChoicesExpanded}
                        aria-controls="checkout-room-options"
                        onClick={() => setRoomChoicesExpanded((expanded) => !expanded)}
                      >
                        {roomChoicesExpanded ? "Keep selected room" : "Change room selection"}
                      </Button>
                    ) : null}
                  </div>
                  {selectedDate ? (
                    <div id="checkout-room-options" className="mt-4 grid gap-4">
                      {requiresAccommodation && (roomChoicesExpanded || !selectedRoom) ? (
                        <RetreatRoomChoices
                          options={selectedDate.roomOptions}
                          places={selectedDate.availableSpaces}
                          selectedId={selectedRoomId}
                          currency={retreat.currency}
                          guestCount={selectedGuestCount}
                          onGuestCountChange={setSelectedGuestCount}
                          bedPreference={bedPreference}
                          onBedPreferenceChange={setBedPreference}
                          onSelect={(room) => {
                            if (room && room.availableSpots > 0 && !room.isWaitlistOnly)
                              track("room_selected", {
                                event_id: retreat.slug,
                                event_type: "retreat",
                                room_category: isPrivateRoom(room) ? "private" : "shared",
                                occupancy: selectedGuestCount === 2 ? 2 : 1,
                              });
                            setSelectedRoomId(room?.id || "");
                            if (room) setRoomChoicesExpanded(false);
                          }}
                        />
                      ) : requiresAccommodation && selectedRoom ? (
                        <div
                          className="border-brand-accent bg-brand-accent/5 space-y-3 rounded-[1.25rem] border p-5"
                          aria-label="Selected room details"
                        >
                          <h3 className="text-xl">
                            {
                              selectedRoomSummary(selectedRoom, selectedGuestCount, bedPreference)
                                .label
                            }
                          </h3>
                          <p>
                            {getGuestCountLabel(selectedGuestCount, purchaseMode)} ·{" "}
                            {
                              selectedRoomSummary(selectedRoom, selectedGuestCount, bedPreference)
                                .bedLabel
                            }
                          </p>
                        </div>
                      ) : (
                        selectedDate.roomOptions
                          .filter(
                            (room) =>
                              roomChoicesExpanded || !selectedRoom || room.id === selectedRoom.id
                          )
                          .map((roomOption) => {
                            const isSelected = roomOption.id === selectedRoom?.id;
                            const isUnavailable =
                              roomOption.isWaitlistOnly || roomOption.availableSpots <= 0;
                            return (
                              <button
                                key={roomOption.id}
                                type="button"
                                disabled={isUnavailable}
                                aria-pressed={isSelected}
                                className={`rounded-[1.25rem] border p-5 text-left transition-colors ${
                                  isSelected
                                    ? "border-brand-accent bg-brand-accent/5"
                                    : "hover:bg-secondary/20"
                                } ${isUnavailable ? "opacity-60" : ""}`}
                                onClick={() => {
                                  setSelectedRoomId(roomOption.id);
                                  setRoomChoicesExpanded(false);
                                  setSelectedGuestCount(getDefaultGuestCount(roomOption));
                                }}
                              >
                                <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                                  <div className="min-w-0 space-y-2">
                                    <div className="flex flex-wrap items-center gap-3">
                                      <p className="text-xl">{roomOption.label}</p>
                                      {/* <span className="bg-secondary/60 rounded-full px-3 py-1 text-xs tracking-[0.16em] uppercase">
                                  {getRoomAvailabilityLabel(roomOption)}
                                </span> */}
                                    </div>
                                    {(roomOption.bookingUnit !== "online_live_place" ||
                                      selectedDate.isRecorded !== false) &&
                                      roomOption.description && (
                                        <p className="text-muted-foreground text-sm leading-relaxed">
                                          {roomOption.description}
                                        </p>
                                      )}
                                    <div className="text-muted-foreground flex flex-wrap gap-4 text-sm">
                                      <span className="inline-flex items-center gap-2">
                                        <Users className="h-4 w-4" />
                                        {getRoomGuestLabel(roomOption)}
                                      </span>
                                      <span className="inline-flex items-center gap-2">
                                        {isOnlineExperience ? (
                                          <>
                                            <MonitorPlay className="h-4 w-4" />
                                            Live access
                                          </>
                                        ) : requiresAccommodation ? (
                                          <>
                                            <BedDouble className="h-4 w-4" />
                                            {roomOption.type === "single"
                                              ? "Private room"
                                              : roomOption.type === "shared_private" ||
                                                  roomOption.type === "private"
                                                ? "Private room"
                                                : "Shared accommodation"}
                                          </>
                                        ) : (
                                          <>
                                            <Ticket className="h-4 w-4" />
                                            One event place
                                          </>
                                        )}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="border-brand-dark/10 border-t pt-4 text-left md:min-w-40 md:border-t-0 md:pt-0 md:text-right">
                                    <p className="text-2xl">
                                      {formatMoney(
                                        getRoomRatePlans(roomOption)[0]
                                          ? getEffectiveRetreatRatePricePence(
                                              getRoomRatePlans(roomOption)[0]
                                            )
                                          : roomOption.normalPricePence,
                                        retreat.currency
                                      )}
                                    </p>
                                    {getRoomRatePlans(roomOption)[0] &&
                                    isRetreatEarlyBirdActive({
                                      earlyBirdPricePence:
                                        getRoomRatePlans(roomOption)[0]?.earlyBirdPricePence,
                                      earlyBirdEndsAt:
                                        getRoomRatePlans(roomOption)[0]?.earlyBirdEndsAt,
                                      totalPricePence:
                                        getRoomRatePlans(roomOption)[0]?.totalPricePence ||
                                        roomOption.normalPricePence,
                                    }) ? (
                                      <p className="text-muted-foreground mt-1 text-xs">
                                        Early bird saves{" "}
                                        {formatMoney(
                                          getEarlyBirdSavingPence(getRoomRatePlans(roomOption)[0]),
                                          retreat.currency
                                        )}
                                        . Standard{" "}
                                        {formatMoney(
                                          getRoomRatePlans(roomOption)[0]?.totalPricePence ||
                                            roomOption.normalPricePence,
                                          retreat.currency
                                        )}
                                      </p>
                                    ) : null}
                                    <p className="text-muted-foreground mt-1 text-sm">
                                      {selectedDate?.paymentPolicy === "full_payment"
                                        ? "Due today "
                                        : "Deposit today "}
                                      {formatMoney(
                                        getDepositAmountForPricePence(
                                          roomOption,
                                          getRoomRatePlans(roomOption)[0]
                                            ? getEffectiveRetreatRatePricePence(
                                                getRoomRatePlans(roomOption)[0]
                                              )
                                            : roomOption.normalPricePence
                                        ),
                                        retreat.currency
                                      )}
                                    </p>
                                  </div>
                                </div>
                              </button>
                            );
                          })
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {!requiresAccommodation && selectedRoom && selectedRoomRatePlans.length > 1 ? (
                <div className="marketing-panel rounded-3xl p-4 sm:p-5">
                  {isOnlineExperience ? (
                    <RetreatTicketChoices
                      rates={selectedRoomRatePlans}
                      currency={retreat.currency}
                      selected={selectedGuestCount}
                      places={Math.min(
                        selectedRoom.availableSpots,
                        selectedDate?.availableSpaces ?? 0
                      )}
                      onSelect={(count) => {
                        trackSelectedTicket(retreat.slug, selectedDate?.eventKind, count);
                        setSelectedGuestCount(count);
                      }}
                    />
                  ) : (
                    <div className="mt-6">
                      <p className="text-muted-foreground text-sm">
                        How many people will use this {optionLabel}?
                      </p>
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        {selectedRoomRatePlans.map((ratePlan) => (
                          <button
                            key={ratePlan.guestCount}
                            type="button"
                            aria-pressed={selectedGuestCount === ratePlan.guestCount}
                            onClick={() => setSelectedGuestCount(ratePlan.guestCount)}
                            className={`rounded-2xl border p-4 text-left transition-colors ${
                              selectedGuestCount === ratePlan.guestCount
                                ? "border-brand-accent bg-brand-accent/5"
                                : "hover:bg-secondary/20"
                            }`}
                          >
                            <p className="text-base">
                              {getGuestCountLabel(ratePlan.guestCount, purchaseMode)}
                            </p>
                            <p className="text-muted-foreground mt-1 text-sm">
                              {formatMoney(
                                getEffectiveRetreatRatePricePence(ratePlan),
                                retreat.currency
                              )}{" "}
                              total
                            </p>
                            {isRetreatEarlyBirdActive({
                              earlyBirdPricePence: ratePlan.earlyBirdPricePence,
                              earlyBirdEndsAt: ratePlan.earlyBirdEndsAt,
                              totalPricePence: ratePlan.totalPricePence,
                            }) ? (
                              <p className="text-muted-foreground mt-1 text-xs">
                                Early bird saves{" "}
                                {formatMoney(getEarlyBirdSavingPence(ratePlan), retreat.currency)}.
                                Standard {formatMoney(ratePlan.totalPricePence, retreat.currency)}.
                              </p>
                            ) : null}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
              {!requiresAccommodation && requiresBedPreference(selectedRoom, selectedGuestCount) ? (
                <div className="marketing-panel rounded-3xl p-4 sm:p-5">
                  <RetreatBedPreference value={bedPreference} onChange={setBedPreference} />
                </div>
              ) : null}

              <div className="marketing-panel rounded-3xl p-4 sm:p-5">
                <h2 className="text-2xl">
                  {isOnlineExperience ? "Your details" : "Purchaser details"}
                </h2>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="purchaserFirstName">First name</Label>
                    <Input
                      id="purchaserFirstName"
                      required
                      value={purchaserFirstName}
                      onChange={(event) =>
                        setFormData((current) => ({
                          ...current,
                          purchaserFirstName: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="purchaserLastName">Last name</Label>
                    <Input
                      id="purchaserLastName"
                      required
                      value={purchaserLastName}
                      onChange={(event) =>
                        setFormData((current) => ({
                          ...current,
                          purchaserLastName: event.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  <Label htmlFor="purchaserEmail">Email</Label>
                  <Input
                    id="purchaserEmail"
                    required
                    type="email"
                    value={purchaserEmail}
                    onChange={(event) =>
                      setFormData((current) => ({
                        ...current,
                        purchaserEmail: event.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              {purchaseMode === "self" ? (
                <>
                  {requiresPracticalRegistration ? (
                    <div className="marketing-panel rounded-3xl p-4 sm:p-5">
                      <div className="flex items-start gap-3 rounded-xl border p-4">
                        <Checkbox
                          id="bookingForAnotherAttendee"
                          checked={formData.bookingForAnotherAttendee}
                          onCheckedChange={(checked) =>
                            setFormData((current) => ({
                              ...current,
                              bookingForAnotherAttendee: checked === true,
                            }))
                          }
                        />
                        <div>
                          <label htmlFor="bookingForAnotherAttendee" className="cursor-pointer">
                            The attendee is someone else
                          </label>
                          <p className="text-muted-foreground mt-1 text-sm">
                            Keep the purchaser and attendee separate if you are securing the place
                            for another person.
                          </p>
                        </div>
                      </div>

                      {formData.bookingForAnotherAttendee ? (
                        <div className="mt-6">
                          <h2 className="text-2xl">Attendee details</h2>
                          <div className="mt-4 grid gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                              <Label htmlFor="attendeeFirstName">First name</Label>
                              <Input
                                id="attendeeFirstName"
                                required={formData.bookingForAnotherAttendee}
                                value={formData.attendeeFirstName}
                                onChange={(event) =>
                                  setFormData((current) => ({
                                    ...current,
                                    attendeeFirstName: event.target.value,
                                  }))
                                }
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="attendeeLastName">Last name</Label>
                              <Input
                                id="attendeeLastName"
                                required={formData.bookingForAnotherAttendee}
                                value={formData.attendeeLastName}
                                onChange={(event) =>
                                  setFormData((current) => ({
                                    ...current,
                                    attendeeLastName: event.target.value,
                                  }))
                                }
                              />
                            </div>
                          </div>
                          <div className="mt-4 space-y-2">
                            <Label htmlFor="attendeeEmail">Email</Label>
                            <Input
                              id="attendeeEmail"
                              required={formData.bookingForAnotherAttendee}
                              type="email"
                              value={formData.attendeeEmail}
                              onChange={(event) =>
                                setFormData((current) => ({
                                  ...current,
                                  attendeeEmail: event.target.value,
                                }))
                              }
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {(requiresAccommodation || isOnlineExperience) &&
                  selectedRoom &&
                  selectedGuestCount > 1 ? (
                    <div className="rounded-3xl border p-6">
                      <h2 className="text-2xl">
                        {isOnlineExperience
                          ? "Your second guest"
                          : "Second guest details (optional for now)"}
                      </h2>
                      {isOnlineExperience ? (
                        <>
                          <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                            Each of you will need to complete your own registration details before
                            the workshop. You can join from the same device or from different
                            locations.
                          </p>
                          <fieldset className="mt-4 rounded-xl border p-4 text-sm">
                            <legend className="px-1">
                              How would you like to share their invitation?
                            </legend>
                            {(
                              [
                                ["recipient", "Email an invitation directly to my guest."],
                                ["buyer", "Send me a link to share with them."],
                              ] as const
                            ).map(([value, label]) => (
                              <label
                                key={value}
                                className="flex min-h-11 cursor-pointer items-center gap-3"
                              >
                                <input
                                  type="radio"
                                  name="invitation-delivery"
                                  value={value}
                                  checked={formData.invitationDelivery === value}
                                  onChange={() =>
                                    setFormData((current) => ({
                                      ...current,
                                      invitationDelivery: value,
                                    }))
                                  }
                                />
                                <span>
                                  <span className="block">{label}</span>
                                  {value === "buyer" ? (
                                    <span className="text-muted-foreground block">
                                      I’ll email you a link to pass on to your guest. It can only be
                                      used once, so please share it directly with them.
                                    </span>
                                  ) : null}
                                </span>
                              </label>
                            ))}
                          </fieldset>
                        </>
                      ) : (
                        <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                          You can add these details now or provide them later from your retreat
                          booking. If you start this section, complete the guest&apos;s name and
                          email.
                        </p>
                      )}
                      <div className="mt-4 grid gap-4 md:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="guestTwoFirstName">First name</Label>
                          <Input
                            required={isOnlineExperience}
                            id="guestTwoFirstName"
                            value={formData.guestTwoFirstName}
                            onChange={(event) =>
                              setFormData((current) => ({
                                ...current,
                                guestTwoFirstName: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="guestTwoLastName">Last name</Label>
                          <Input
                            required={isOnlineExperience}
                            id="guestTwoLastName"
                            value={formData.guestTwoLastName}
                            onChange={(event) =>
                              setFormData((current) => ({
                                ...current,
                                guestTwoLastName: event.target.value,
                              }))
                            }
                          />
                        </div>
                      </div>
                      {sharesInvitation ? null : (
                        <>
                          <div className="mt-4 space-y-2">
                            <Label htmlFor="guestTwoEmail">Email</Label>
                            <Input
                              required={isOnlineExperience}
                              id="guestTwoEmail"
                              type="email"
                              value={formData.guestTwoEmail}
                              onChange={(event) =>
                                setFormData((current) => ({
                                  ...current,
                                  guestTwoEmail: event.target.value,
                                }))
                              }
                            />
                          </div>
                          <p className="text-muted-foreground mt-4 text-sm">
                            Use your guest’s own email address. They’ll receive an invitation to
                            complete their private registration details after payment.
                          </p>
                        </>
                      )}
                    </div>
                  ) : null}
                </>
              ) : null}

              {purchaseMode === "self" && selectableAddons.length > 0 ? (
                <details className="marketing-panel rounded-3xl p-4 sm:p-5">
                  <summary className="cursor-pointer text-2xl">Optional extras</summary>
                  <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                    Extras are paid today and reserved with your booking.
                  </p>
                  <div className="mt-6 space-y-3">
                    {selectableAddons.map((addon) => {
                      const quantity = addonQuantities[addon.id] || 0;
                      const maximumQuantity = Math.min(addon.availableQuantity ?? 10, 10);
                      return (
                        <div
                          key={addon.id}
                          className="grid gap-4 rounded-[1.25rem] border p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-3">
                              <p className="text-lg">{addon.name}</p>
                              <span className="text-muted-foreground text-sm">
                                {formatMoney(addon.pricePence, addon.currency)} each
                              </span>
                            </div>
                            {addon.description ? (
                              <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
                                {addon.description}
                              </p>
                            ) : null}
                            {addon.availableQuantity !== null ? (
                              <p className="text-muted-foreground mt-2 text-xs">
                                {addon.availableQuantity} available
                              </p>
                            ) : null}
                          </div>
                          <div
                            className="flex items-center gap-2"
                            aria-label={`${addon.name} quantity`}
                          >
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              disabled={quantity === 0}
                              onClick={() =>
                                setAddonQuantities((current) => ({
                                  ...current,
                                  [addon.id]: Math.max((current[addon.id] || 0) - 1, 0),
                                }))
                              }
                              aria-label={`Remove one ${addon.name}`}
                            >
                              <Minus className="h-4 w-4" />
                            </Button>
                            <output className="w-8 text-center tabular-nums" aria-live="polite">
                              {quantity}
                            </output>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              disabled={quantity >= maximumQuantity}
                              onClick={() =>
                                setAddonQuantities((current) => ({
                                  ...current,
                                  [addon.id]: Math.min(
                                    (current[addon.id] || 0) + 1,
                                    maximumQuantity
                                  ),
                                }))
                              }
                              aria-label={`Add one ${addon.name}`}
                            >
                              <Plus className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              ) : null}

              {purchaseMode === "self" && selectedRoom && !requiresFullPayment ? (
                <div className="marketing-panel rounded-3xl p-4 sm:p-5">
                  <h2 className="text-2xl">Choose how to pay</h2>
                  {selectedDate?.refundNotes && (
                    <p className="mt-2 text-sm">
                      {paymentCopy && paymentOption === "pay_in_full"
                        ? paymentCopy.paidInFullNotice
                        : selectedDate.refundNotes}
                    </p>
                  )}
                  {requiresFullPayment ? (
                    <div className="border-brand-accent bg-brand-accent/5 mt-6 rounded-[1.25rem] border p-5">
                      <p className="text-xl">Full payment required</p>
                      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                        Pay{" "}
                        {formatMoney(effectiveTotalPricePence + addonTotalPence, retreat.currency)}{" "}
                        today. No balance is due later and no separate pay-in-full discount applies.
                      </p>
                    </div>
                  ) : (
                    <div className="mt-4 grid gap-4 md:grid-cols-2">
                      <button
                        type="button"
                        aria-pressed={paymentOption === "deposit"}
                        className={`rounded-[1.25rem] border p-5 text-left transition-colors ${
                          paymentOption === "deposit"
                            ? "border-brand-accent bg-brand-accent/5"
                            : "hover:bg-secondary/20"
                        }`}
                        onClick={() => setPaymentOption("deposit")}
                      >
                        <p className="text-lg">{paymentCopy ? "Pay a deposit" : "Pay deposit"}</p>
                        <p className="mt-2 text-2xl font-semibold">
                          {formatMoney(depositAmountPence + addonTotalPence, retreat.currency)}
                        </p>
                        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                          {paymentCopy ? (
                            paymentCopy.depositOption
                          ) : (
                            <>
                              Secure your place today. The remaining{" "}
                              {formatMoney(depositBalanceAmountPence, retreat.currency)} is paid{" "}
                              {balanceDueLabel ? `by ${balanceDueLabel}` : "later by balance link"}.
                            </>
                          )}
                          {(!paymentCopy || addonTotalPence > 0) &&
                            " Optional extras are included in today's payment."}
                        </p>
                      </button>

                      <button
                        type="button"
                        aria-pressed={paymentOption === "pay_in_full"}
                        className={`rounded-[1.25rem] border p-5 text-left transition-colors ${
                          paymentOption === "pay_in_full"
                            ? "border-brand-accent bg-brand-accent/5"
                            : "hover:bg-secondary/20"
                        }`}
                        onClick={() => setPaymentOption("pay_in_full")}
                      >
                        <p className="text-lg">Pay in full</p>
                        <p className="mt-2 text-2xl font-semibold">
                          {formatMoney(payInFullTotalPence + addonTotalPence, retreat.currency)}
                        </p>
                        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                          {paymentCopy
                            ? paymentCopy.payInFullOption
                            : "Secure your place with everything paid and no remaining balance to think about."}
                        </p>
                      </button>
                    </div>
                  )}
                </div>
              ) : null}

              {purchaseMode === "self" ? (
                <>
                  {requiresFullPayment &&
                    ["online_workshop", "in_person_workshop"].includes(
                      selectedDate.eventKind || ""
                    ) && (
                      <p className="text-muted-foreground text-sm">
                        Have a discount code? Enter it securely on the next payment page.
                      </p>
                    )}

                  <div className="rounded-3xl border p-4 [&>div]:mt-3 [&>label]:mt-3">
                    <h2 className="text-2xl">
                      {isOnlineExperience ? "Before you book" : "Agreements"}
                    </h2>

                    {termsState && !termsState.isCurrent ? (
                      termsChecklist
                    ) : termsState?.isCurrent ? (
                      <div className="mt-6 flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                        <Check className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>Terms & Conditions already accepted on your account.</span>
                      </div>
                    ) : (
                      <label className="mt-6 flex items-start gap-3 text-sm">
                        <Checkbox
                          checked={formData.agreedToTerms}
                          onCheckedChange={(checked) =>
                            setFormData((current) => ({
                              ...current,
                              agreedToTerms: checked === true,
                            }))
                          }
                        />
                        <span>
                          I agree to the{" "}
                          <Link href="/terms" target="_blank" className="text-primary underline">
                            Terms & Conditions
                          </Link>{" "}
                          and have read the{" "}
                          <Link
                            href="/refund-policy"
                            target="_blank"
                            className="text-primary underline"
                          >
                            Refund & Cancellation Policy
                          </Link>
                          .
                        </span>
                      </label>
                    )}

                    {isOnlineExperience && selectedDate && effectiveTotalPricePence > 0 ? (
                      <p className="mt-4 text-sm">
                        {getOnlineCancellationNote({
                          startsAt: selectedDate.startDate,
                          timezone: selectedDate.timezone,
                          totalPence: effectiveTotalPricePence,
                          currency: retreat.currency,
                        })}
                      </p>
                    ) : null}
                    <p className="text-muted-foreground mt-4 text-sm">
                      {isSimpleCheckout
                        ? nextSteps
                        : "Each guest completes their own details in My Studio."}
                    </p>
                  </div>
                </>
              ) : (
                <div className="rounded-3xl border p-6">
                  <h2 className="flex items-center gap-2 text-2xl">
                    <Gift className="text-brand-accent h-5 w-5" />
                    Gift details
                  </h2>

                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="recipientFirstName">Recipient first name</Label>
                      <Input
                        id="recipientFirstName"
                        required
                        value={formData.recipientFirstName}
                        onChange={(event) =>
                          setFormData((current) => ({
                            ...current,
                            recipientFirstName: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="recipientLastName">Recipient last name</Label>
                      <Input
                        id="recipientLastName"
                        required
                        value={formData.recipientLastName}
                        onChange={(event) =>
                          setFormData((current) => ({
                            ...current,
                            recipientLastName: event.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div className="mt-4 space-y-2">
                    <Label htmlFor="recipientEmail">Recipient email</Label>
                    <Input
                      id="recipientEmail"
                      required
                      type="email"
                      value={formData.recipientEmail}
                      onChange={(event) =>
                        setFormData((current) => ({
                          ...current,
                          recipientEmail: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="mt-4 space-y-2">
                    <Label htmlFor="recipientMessage">Message</Label>
                    <Textarea
                      id="recipientMessage"
                      value={formData.recipientMessage}
                      onChange={(event) =>
                        setFormData((current) => ({
                          ...current,
                          recipientMessage: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="mt-4 rounded-xl border p-4">
                    <p className="text-sm">Delivery</p>
                    <div className="mt-3 flex flex-col gap-3 text-sm">
                      <label className="flex cursor-pointer items-center gap-3">
                        <input
                          type="radio"
                          checked={formData.deliveryTarget === "recipient"}
                          onChange={() =>
                            setFormData((current) => ({
                              ...current,
                              deliveryTarget: "recipient",
                            }))
                          }
                        />
                        <span className="inline-flex items-center gap-2">
                          <Mail className="h-4 w-4" />
                          Email the gift directly to them.
                        </span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-3">
                        <input
                          type="radio"
                          checked={formData.deliveryTarget === "buyer"}
                          onChange={() =>
                            setFormData((current) => ({
                              ...current,
                              deliveryTarget: "buyer",
                            }))
                          }
                        />
                        <span>Send me the gift link to share myself.</span>
                      </label>
                    </div>
                  </div>
                  <div className="bg-secondary/20 text-muted-foreground mt-4 rounded-xl border p-4 text-sm">
                    {selectedDate?.paymentCopy && (
                      <p className="mb-3">{selectedDate.paymentCopy.paidInFullNotice}</p>
                    )}
                    {termsState && !termsState.isCurrent ? (
                      termsChecklist
                    ) : termsState?.isCurrent ? (
                      <p className="mb-3 flex items-start gap-2 text-emerald-800">
                        <Check className="mt-0.5 h-4 w-4 shrink-0" />
                        Current Terms & Conditions already accepted on your account.
                      </p>
                    ) : (
                      <label className="text-foreground mb-3 flex items-start gap-3">
                        <Checkbox
                          checked={formData.agreedToTerms}
                          onCheckedChange={(checked) =>
                            setFormData((current) => ({
                              ...current,
                              agreedToTerms: checked === true,
                            }))
                          }
                        />
                        <span>
                          I agree to the{" "}
                          <Link href="/terms" target="_blank" className="text-primary underline">
                            Terms & Conditions
                          </Link>{" "}
                          and have read the{" "}
                          <Link
                            href="/refund-policy"
                            target="_blank"
                            className="text-primary underline"
                          >
                            Refund & Cancellation Policy
                          </Link>
                          . The recipient will complete any required registration agreements when
                          they redeem the gift.
                        </span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={isSubmitting || !termsSatisfied || !selectedRoom || !bookableSelection}
              >
                {isSubmitting
                  ? "Redirecting..."
                  : `${purchaseMode === "gift" ? "Continue to gift payment" : "Continue to payment"} · ${formatMoney(purchaseMode === "gift" ? payInFullTotalPence : dueTodayPence, retreat.currency)}`}

                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </form>
          </div>
        </div>
      </section>
    </Layout>
  );
}
