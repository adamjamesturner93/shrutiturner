import React from "react";
import { pairSavings } from "@/lib/retreats/pair-savings";
import {
  getEffectiveRetreatRatePricePence,
  type RetreatRatePlanInput,
} from "@/lib/retreats/pricing";

export function RetreatTicketChoices({
  rates,
  currency,
  selected,
  places,
  onSelect,
}: {
  rates: RetreatRatePlanInput[];
  currency: string;
  selected: number;
  places: number;
  onSelect: (count: number) => void;
}) {
  const single = rates.find((rate) => rate.guestCount === 1);
  if (!single) return null;
  const money = (pence: number) =>
    new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      minimumFractionDigits: pence % 100 ? 2 : 0,
    }).format(pence / 100);
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-2 font-medium">Choose your tickets</legend>
      {rates
        .filter((rate) => rate.guestCount === 1 || places >= 2)
        .map((rate) => {
          const pair = rate.guestCount === 2;
          const total = getEffectiveRetreatRatePricePence(rate);
          const savings = pair && pairSavings(getEffectiveRetreatRatePricePence(single), total);
          return (
            <label
              key={rate.guestCount}
              className={`cursor-pointer rounded-xl border p-4 focus-within:ring-2 ${pair ? "border-brand-accent bg-brand-accent/10" : ""}`}
            >
              <input
                type="radio"
                name="ticket-count"
                checked={selected === rate.guestCount}
                onChange={() => onSelect(rate.guestCount)}
              />{" "}
              <span className="font-medium">
                {pair ? "Two tickets" : places === 1 ? "1 place left" : "One ticket"} ·{" "}
                {money(total)} total
              </span>
              {savings && <strong className="mt-2 block">{savings}</strong>}
              {pair && total % 2 === 0 && (
                <span className="block text-sm">{money(total / 2)} per person</span>
              )}
            </label>
          );
        })}
    </fieldset>
  );
}
