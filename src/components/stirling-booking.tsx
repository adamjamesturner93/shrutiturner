"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Gift } from "lucide-react";
import { RetreatRoomChoices } from "@/components/retreat-room-choices";
import { Button } from "@/components/ui/button";
import type { RetreatCombinedContent, RetreatRoomOptionContent } from "@/lib/content/types";
import type { BedPreference } from "@/lib/retreats/bed-preference";
import {
  formatRetreatDateTimeRange,
  getBookableRates,
  getRetreatStartingPrice,
} from "@/lib/retreats/presentation";

type RetreatDate = RetreatCombinedContent["dates"][number];

/** The Stirling booking panel: one price per choice, in the order someone needs them. */
export function StirlingBooking({
  date,
  dateChoices,
  slug,
  normalPrice,
  money,
  currency,
  room,
  guestCount,
  bedPreference,
  totalPence,
  dueTodayPence,
  checkoutHref,
  giftHref,
  giftLabel,
  contactHref,
  onGuestCountChange,
  onBedPreferenceChange,
  onRoomChange,
}: {
  date: RetreatDate;
  /** Shown instead of the single date when there is more than one to choose from. */
  dateChoices?: ReactNode;
  slug: string;
  normalPrice: number;
  money: (pence: number) => string;
  currency: string;
  room: RetreatRoomOptionContent | null;
  guestCount: number;
  bedPreference: BedPreference;
  totalPence: number | null;
  dueTodayPence: number | null;
  checkoutHref: string;
  giftHref: string;
  giftLabel: string;
  contactHref: string;
  onGuestCountChange: (count: number) => void;
  onBedPreferenceChange: (bed: BedPreference) => void;
  onRoomChange: (room: RetreatRoomOptionContent | null) => void;
}) {
  // Held against its date, so changing date starts the choice again.
  const [bedsNeededFor, setBedsNeededFor] = useState("");
  const needsBeds = !room && bedsNeededFor === date.id;
  const from = getRetreatStartingPrice(date, normalPrice * 100);
  const terms = date.paymentCopy;
  const summary: [string, string][] =
    totalPence != null && dueTodayPence != null
      ? [
          ["Total", money(totalPence)],
          ["Due today", money(dueTodayPence)],
          ...(totalPence > dueTodayPence
            ? ([
                ["Remaining balance", money(totalPence - dueTodayPence)],
                ["Balance due", terms?.balanceDeadline ?? ""],
              ] as [string, string][])
            : []),
        ]
      : [];
  const link = "text-brand-accent inline-block py-1 underline underline-offset-4";

  return (
    <div className="space-y-6">
      <div className="bg-brand-dark -mx-6 -mt-6 space-y-2 rounded-t-[1.9rem] p-6 text-white">
        <h2 className="text-2xl">Book your place</h2>
        {!dateChoices && (
          <p>{formatRetreatDateTimeRange(date.startDate, date.endDate, date.timezone)}</p>
        )}
        <p>Maximum {date.totalSpaces} guests</p>
        <p className="text-xl">
          {from.isFromPrice && "From "}
          {money(from.lowestPricePence)} per person
        </p>
      </div>
      {dateChoices}
      {terms && (
        <div className="space-y-2 text-sm leading-relaxed">
          {terms.choice && <p className="font-medium">{terms.choice}</p>}
          <p>{terms.deadlines}</p>
        </div>
      )}
      <RetreatRoomChoices
        key={date.id}
        options={date.roomOptions}
        places={date.availableSpaces}
        selectedId={room?.id || ""}
        currency={currency}
        guestCount={guestCount}
        onGuestCountChange={onGuestCountChange}
        bedPreference={bedPreference}
        onBedPreferenceChange={onBedPreferenceChange}
        onSelect={(nextRoom, nextNeedsBeds) => {
          setBedsNeededFor(nextNeedsBeds ? date.id : "");
          onRoomChange(nextRoom);
        }}
      />
      <div aria-live="polite" className="bg-brand-warm/30 rounded-2xl border p-4">
        {summary.length ? (
          <dl className="space-y-1">
            {summary.map(([label, value]) => (
              <div className="flex flex-wrap justify-between gap-x-3" key={label}>
                <dt>{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm">
            {needsBeds
              ? "Choose a king bed or twin beds to see your total."
              : "Choose your room to see your total and what's due today."}
          </p>
        )}
      </div>
      <div className="space-y-3">
        {room && getBookableRates(date, room).some((rate) => rate.guestCount === guestCount) ? (
          <>
            <Button asChild className="w-full" size="lg">
              <Link href={checkoutHref}>
                Book your place
                <ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" className="w-full">
              <Link href={giftHref}>
                {giftLabel}
                <Gift aria-hidden="true" className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </>
        ) : (
          <Button type="button" className="w-full" size="lg" disabled>
            {needsBeds ? "Choose your beds" : "Choose an available room"}
          </Button>
        )}
      </div>
      <div className="space-y-3 border-t pt-5">
        <div className="flex flex-col items-start gap-1 text-sm">
          <a className={link} href="#cancellation">
            View cancellation arrangements
          </a>
          <Link
            className={link}
            href={`/contact?retreat=${encodeURIComponent(slug)}&topic=accessibility`}
          >
            Ask me about accessibility
          </Link>
        </div>
        <Button asChild variant="outline" className="w-full">
          <Link href={contactHref}>Ask me a question</Link>
        </Button>
      </div>
    </div>
  );
}
