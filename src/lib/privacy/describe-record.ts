import { HEALTH_CATEGORIES } from "@/data/health-profile-data";

const TITLES: Record<string, string> = {
  activity: "Took part",
  coaching_change: "Coaching arrangement",
  health_declaration: "Health declaration",
  booking_health: "Health answers given when booking",
  exercise_clearance: "Exercise clearance",
  acceptance: "Agreement accepted",
};

const CONDITIONS = new Map(
  HEALTH_CATEGORIES.flatMap(({ items }) => items.map(({ key, label }) => [key, label] as const))
);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** "cancelledAfterStartAt" and "paid_in_full" become "Cancelled after start at" and "Paid in full". */
const words = (text: string) => {
  const spaced = text
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const formatDate = (value: string | Date, withTime: boolean) =>
  new Date(value).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    dateStyle: "long",
    ...(withTime ? { timeStyle: "short" } : {}),
  });

function describeValue(value: unknown): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  if (typeof value !== "string") return String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value, false);
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value)) return formatDate(value, true);
  return /^[a-z]+(_[a-z]+)+$/.test(value) ? words(value) : value;
}

/** Declarations were saved in two shapes: a list of conditions, or conditions and details by key. */
function describeConditions(declaration: Record<string, unknown>) {
  const details = isObject(declaration.details) ? declaration.details : {};
  const chosen: Array<[string, unknown]> = Array.isArray(declaration.conditions)
    ? declaration.conditions
        .filter(isObject)
        .map((item) => [String(item.conditionKey), item.detail])
    : isObject(declaration.conditions)
      ? Object.entries(declaration.conditions)
          .filter(([, selected]) => selected)
          .map(([key]) => [key, details[key]])
      : [];
  return chosen
    .map(([key, detail]) => `${CONDITIONS.get(key) || words(key)}${detail ? `: ${detail}` : ""}`)
    .join("\n");
}

type Row = { label: string; value: string };

function toRows(data: Record<string, unknown>, prefix = ""): Row[] {
  return Object.entries(data).flatMap(([key, value]): Row[] => {
    const label = prefix ? `${prefix}: ${words(key).toLowerCase()}` : words(key);
    if (value === null || value === undefined || value === "") return [];
    if (key === "declaration" && isObject(value)) {
      const rest = Object.fromEntries(
        Object.entries(value).filter(([name]) => name !== "conditions" && name !== "details")
      );
      const conditions = describeConditions(value);
      return [
        ...(conditions ? [{ label: "Health conditions", value: conditions }] : []),
        ...toRows(rest),
      ];
    }
    if (Array.isArray(value))
      return value.flatMap((item, index) =>
        isObject(item)
          ? toRows(item, `${label} ${index + 1}`)
          : [{ label, value: describeValue(item) }]
      );
    return isObject(value) ? toRows(value, label) : [{ label, value: describeValue(value) }];
  });
}

/** Turns a saved copy into plain headings and answers. Everything in it is shown. */
export function describeRecord(record: {
  type: string;
  occurredAt: string;
  endsAt: string | null;
  data: unknown;
}) {
  return {
    title: TITLES[record.type] || words(record.type),
    when: `${formatDate(record.occurredAt, false)}${
      record.type !== "activity"
        ? ""
        : record.endsAt
          ? ` to ${formatDate(record.endsAt, false)}`
          : ", still current"
    }`,
    rows: isObject(record.data) ? toRows(record.data) : [],
  };
}
