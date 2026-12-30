export function dateLabel(value: string | Date, timezone = "Europe/London") {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(value));
}
export function timeLabel(value: string | Date, timezone = "Europe/London") {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(new Date(value))
    .replace(/\s/g, "");
}
export function dateRange(
  start: string | Date,
  end?: string | Date | null,
  timezone = "Europe/London"
) {
  const a = dateLabel(start, timezone);
  if (!end || a === dateLabel(end, timezone)) return a;
  const parts = (v: string | Date) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      day: "numeric",
      month: "long",
      year: "numeric",
    }).formatToParts(new Date(v));
  const get = (v: string | Date, type: string) => parts(v).find((p) => p.type === type)?.value;
  if (get(start, "year") === get(end, "year")) {
    return `${get(start, "day")}${get(start, "month") === get(end, "month") ? "" : ` ${get(start, "month")}`}–${dateLabel(end, timezone)}`;
  }
  return `${a} – ${dateLabel(end, timezone)}`;
}
export function sessionLabel(value: string | Date, timezone = "Europe/London") {
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(value));
  return `${day} · ${timeLabel(value, timezone)} ${timezone === "Europe/London" ? "UK time" : timezone}`;
}
