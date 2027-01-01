import type { RetreatCombinedContent, RetreatRoomOptionContent } from "@/lib/content/types";
import {
  calculateOnlineNonRefundableAmount,
  DEFAULT_ONLINE_REFUND_CUTOFF_DAYS,
  getEffectiveRetreatRatePricePence,
  type RetreatRatePlanInput,
} from "@/lib/retreats/pricing";

export type RetreatPriceSummary = {
  lowestPricePence: number;
  isFromPrice: boolean;
};

const DEFAULT_RETREAT_TIMEZONE = "Europe/London";

type RetreatDateParts = {
  day: string;
  month: string;
  year: string;
};

function getRetreatDateParts(date: Date, timezone: string): RetreatDateParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
    timeZone: timezone,
  }).formatToParts(date);

  return {
    day: (parts.find((part) => part.type === "day")?.value || "").replace(/^0/, ""),
    month: parts.find((part) => part.type === "month")?.value || "",
    year: parts.find((part) => part.type === "year")?.value || "",
  };
}

function formatOrdinalDay(day: string) {
  const value = Number(day);
  const remainder100 = value % 100;
  const suffix =
    remainder100 >= 11 && remainder100 <= 13
      ? "th"
      : value % 10 === 1
        ? "st"
        : value % 10 === 2
          ? "nd"
          : value % 10 === 3
            ? "rd"
            : "th";
  return `${value}${suffix}`;
}

function formatRetreatDayMonth(date: Date, timezone: string) {
  const parts = getRetreatDateParts(date, timezone);
  const month = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    timeZone: timezone,
  }).format(date);
  return `${formatOrdinalDay(parts.day)} ${month}`;
}

function formatRetreatFullDate(date: Date, timezone: string) {
  const parts = getRetreatDateParts(date, timezone);
  const monthYear = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: timezone,
  }).format(date);
  return `${formatOrdinalDay(parts.day)} ${monthYear}`;
}

export function formatRetreatDate(
  value: Date | string,
  timezone = DEFAULT_RETREAT_TIMEZONE,
  includeWeekday = false
) {
  const date = typeof value === "string" ? new Date(value) : value;
  const weekday = includeWeekday
    ? `${new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: timezone }).format(date)}, `
    : "";
  return `${weekday}${formatRetreatFullDate(date, timezone)}`;
}

export function formatRetreatDateTimeRange(
  start: Date | string,
  end: Date | string,
  timezone = DEFAULT_RETREAT_TIMEZONE
) {
  const startsAt = typeof start === "string" ? new Date(start) : start;
  const endsAt = typeof end === "string" ? new Date(end) : end;
  const startParts = getRetreatDateParts(startsAt, timezone);
  const endParts = getRetreatDateParts(endsAt, timezone);
  const timeFormatter = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: timezone,
  });
  const startTime = timeFormatter.format(startsAt);
  const endTime = timeFormatter.format(endsAt);

  if (
    startParts.day === endParts.day &&
    startParts.month === endParts.month &&
    startParts.year === endParts.year
  ) {
    return `${startTime}-${endTime} ${formatRetreatFullDate(startsAt, timezone)}`;
  }

  if (startParts.month === endParts.month && startParts.year === endParts.year) {
    const monthYear = new Intl.DateTimeFormat("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: timezone,
    }).format(endsAt);
    return `${startTime} ${formatOrdinalDay(startParts.day)} - ${endTime} ${formatOrdinalDay(endParts.day)} ${monthYear}`;
  }

  if (startParts.year === endParts.year) {
    return `${startTime} ${formatRetreatDayMonth(startsAt, timezone)} - ${endTime} ${formatRetreatFullDate(endsAt, timezone)}`;
  }

  return `${startTime} ${formatRetreatFullDate(startsAt, timezone)} - ${endTime} ${formatRetreatFullDate(endsAt, timezone)}`;
}

type EventDates = {
  startsAt: Date | string;
  endsAt: Date | string;
  timezone?: string;
  eventKind?: string | null;
  retreatType?: string | null;
};

/** What to call an event when writing to the people booked on it. */
export function getEventNoun(
  event: Pick<EventDates, "eventKind" | "retreatType">
): "retreat" | "workshop" {
  return event.retreatType === "online" || event.eventKind?.endsWith("_workshop")
    ? "workshop"
    : "retreat";
}

/** When an event happens, in its own timezone. Online events name it, as people join from anywhere. */
export function formatEventDates(event: EventDates) {
  const dates = formatRetreatDateTimeRange(event.startsAt, event.endsAt, event.timezone);
  if (event.retreatType !== "online" && event.eventKind !== "online_workshop") return dates;
  return `${dates} (${getTimezoneLabel(event.timezone)})`;
}

/** Browsers and the server abbreviate the same timezone differently ("GMT", "GMT+0"). */
export function getTimezoneLabel(timezone = DEFAULT_RETREAT_TIMEZONE) {
  const place =
    timezone === "Europe/London" ? "UK" : timezone.split("/").pop()!.replaceAll("_", " ");
  return `${place} time`;
}

/** "9.30 am", or "6 pm" on the hour. */
function formatClockTime(date: Date, timezone: string) {
  const [hour, minute] = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone,
  })
    .format(date)
    .split(":")
    .map(Number);
  const minutes = minute ? `.${String(minute).padStart(2, "0")}` : "";
  return `${hour % 12 || 12}${minutes} ${hour < 12 ? "am" : "pm"}`;
}

const formatPlainDate = (date: Date, timezone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: timezone,
  }).format(date);

/** An online workshop's date and times, worded the same everywhere someone chooses or books it. */
export function getWorkshopWhen(
  start: Date | string,
  end: Date | string,
  timezone = DEFAULT_RETREAT_TIMEZONE
) {
  const [startsAt, endsAt] = [new Date(start), new Date(end)];
  const day = (date: Date) =>
    `${new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: timezone }).format(date)} ${formatPlainDate(date, timezone)}`;
  const sameDay = day(startsAt) === day(endsAt);
  const date = day(startsAt);
  const time = `${formatClockTime(startsAt, timezone)}–${sameDay ? "" : `${day(endsAt)}, `}${formatClockTime(endsAt, timezone)} ${getTimezoneLabel(timezone)}`;
  return { date, time, full: `${date} · ${time}` };
}

/** The standard cancellation rule for one online workshop. Gifts have their own terms. */
export function getOnlineCancellationNote(input: {
  startsAt: Date | string;
  timezone?: string;
  totalPence: number;
  currency: string;
}) {
  const timezone = input.timezone || DEFAULT_RETREAT_TIMEZONE;
  const cutoff = new Date(
    new Date(input.startsAt).getTime() - DEFAULT_ONLINE_REFUND_CUTOFF_DAYS * 86400000
  );
  const fee = calculateOnlineNonRefundableAmount(input.totalPence);
  const amount = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: input.currency,
    maximumFractionDigits: fee % 100 ? 2 : 0,
  }).format(fee / 100);
  return `Cancel before ${formatClockTime(cutoff, timezone)} ${getTimezoneLabel(timezone)} on ${formatPlainDate(cutoff, timezone)} for a refund less ${amount} per booking. From then on, bookings are non-refundable.`;
}

/** Tells people browsing when an event is full or nearly full. */
export function getPlacesLabel(date: {
  availableSpaces: number;
  roomOptions: Array<{ availableSpots: number }>;
}) {
  const noRooms =
    date.roomOptions.length > 0 && date.roomOptions.every((room) => room.availableSpots <= 0);
  if (date.availableSpaces <= 0 || noRooms) return "Sold out";
  return date.availableSpaces <= 3 ? "Few places left" : null;
}

export function getRetreatCardDateLabels(
  start: string,
  end: string,
  timezone = DEFAULT_RETREAT_TIMEZONE
) {
  const startsAt = new Date(start);
  const endsAt = new Date(end);
  const startParts = getRetreatDateParts(startsAt, timezone);
  const endParts = getRetreatDateParts(endsAt, timezone);
  const sameYear = startParts.year === endParts.year;
  const sameMonth = sameYear && startParts.month === endParts.month;
  const sameDay = sameMonth && startParts.day === endParts.day;
  const timeFormatter = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: timezone,
  });
  const dateLabel = sameDay
    ? formatRetreatFullDate(startsAt, timezone)
    : `${sameMonth ? formatOrdinalDay(startParts.day) : sameYear ? formatRetreatDayMonth(startsAt, timezone) : formatRetreatFullDate(startsAt, timezone)}–${formatRetreatFullDate(endsAt, timezone)}`;
  return {
    dateLabel,
    timeLabel: sameDay
      ? `${timeFormatter.format(startsAt)}–${timeFormatter.format(endsAt)}`
      : `Arrive ${timeFormatter.format(startsAt)} · Leave ${timeFormatter.format(endsAt)}`,
  };
}

export function getRetreatRoomRatePlans(
  roomOption: RetreatRoomOptionContent
): RetreatRatePlanInput[] {
  if (roomOption.ratePlans?.length) {
    return [...roomOption.ratePlans].sort((left, right) => left.guestCount - right.guestCount);
  }

  return [
    {
      guestCount: roomOption.guestCountPerUnit || roomOption.guestsIncluded || 1,
      totalPricePence: roomOption.normalPricePence,
      earlyBirdPricePence: roomOption.earlyBirdPricePence,
    },
  ];
}

/** The prices someone could book now, given both the room and the places left at the event. */
export function getBookableRates(
  date: Pick<
    RetreatCombinedContent["dates"][number],
    "bookingOpen" | "availableSpaces" | "eventKind"
  >,
  room: RetreatRoomOptionContent
) {
  if (date.bookingOpen === false || room.isWaitlistOnly || room.availableSpots <= 0) return [];
  // Two people can share one private room, but each online ticket is its own place.
  const places =
    date.eventKind === "online_workshop"
      ? Math.min(room.availableSpots, date.availableSpaces)
      : date.availableSpaces;
  return getRetreatRoomRatePlans(room).filter((rate) => rate.guestCount <= places);
}

/** The rates to choose from. A sold-out room still shows its normal prices. */
export function getSelectableRates(
  date: RetreatCombinedContent["dates"][number],
  room: RetreatRoomOptionContent
) {
  const bookable = getBookableRates(date, room);
  return bookable.length
    ? bookable
    : getRetreatRoomRatePlans(room).filter(
        (rate) => date.eventKind !== "online_workshop" || rate.guestCount === 1
      );
}

/** Bookable prices, or the normal ones when nothing is left to book. */
function getDateRates(date: RetreatCombinedContent["dates"][number]) {
  const bookable = date.roomOptions.flatMap((room) => getBookableRates(date, room));
  return bookable.length
    ? bookable
    : date.roomOptions
        .flatMap(getRetreatRoomRatePlans)
        .filter((rate) => date.eventKind !== "online_workshop" || rate.guestCount === 1);
}

function summarizePrices(prices: number[], fallbackPricePence: number): RetreatPriceSummary {
  const normalizedPrices = prices.length > 0 ? prices : [Math.max(fallbackPricePence, 0)];
  return {
    lowestPricePence: Math.min(...normalizedPrices),
    isFromPrice: new Set(normalizedPrices).size > 1,
  };
}

export function getRetreatRatePriceSummary(
  ratePlans: RetreatRatePlanInput[],
  fallbackPricePence: number,
  now = new Date()
) {
  return summarizePrices(
    ratePlans.map((rate) => getEffectiveRetreatRatePricePence(rate, now)),
    fallbackPricePence
  );
}

export function getRetreatRoomOptionPriceSummary(
  roomOption: RetreatRoomOptionContent,
  now: Date = new Date()
): RetreatPriceSummary {
  const prices = getRetreatRoomRatePlans(roomOption).map((ratePlan) =>
    getEffectiveRetreatRatePricePence(ratePlan, now)
  );
  return summarizePrices(prices, roomOption.normalPricePence);
}

/**
 * The lowest price someone could book this date for now. Sold-out options only count when nothing
 * is left. Residential prices are per person; tickets show the lowest total.
 */
export function getRetreatStartingPrice(
  date: RetreatCombinedContent["dates"][number],
  fallbackPricePence: number,
  now = new Date()
): RetreatPriceSummary & { perPerson: boolean } {
  const perPerson = date.eventKind === "residential_retreat";
  const prices = getDateRates(date).map((rate) => {
    const total = getEffectiveRetreatRatePricePence(rate, now);
    return perPerson ? Math.round(total / Math.max(1, rate.guestCount)) : total;
  });
  return { ...summarizePrices(prices, fallbackPricePence), perPerson };
}

export function getRetreatPriceSummary(
  retreat: Pick<RetreatCombinedContent, "dates" | "normalPrice">,
  now: Date = new Date()
): RetreatPriceSummary {
  // A closed or full date must not set the price beside one that can still be booked.
  const open = retreat.dates.filter((date) =>
    date.roomOptions.some((room) => getBookableRates(date, room).length)
  );
  const prices = (open.length ? open : retreat.dates).flatMap((date) =>
    getDateRates(date).map((rate) => getEffectiveRetreatRatePricePence(rate, now))
  );
  return summarizePrices(prices, retreat.normalPrice * 100);
}
