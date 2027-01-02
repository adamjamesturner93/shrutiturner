import { HEALTH_CATEGORIES } from "@/data/health-profile-data";

/** The smallest group a total may describe. */
export const SMALLEST_GROUP = 5;

const CONDITION_KEYS = new Set(
  HEALTH_CATEGORIES.flatMap(({ items }) => items.map(({ key }) => key))
);

/** How many people, or null for "fewer than 5". */
export const showPeople = (people: number) => (people >= SMALLEST_GROUP ? people : null);

/**
 * How many had a condition, or null for "not shown". Both sides matter: if everyone had it, the
 * number would tell you about each person who was there.
 */
export const showCondition = (withIt: number, asked: number) =>
  withIt >= SMALLEST_GROUP && asked - withIt >= SMALLEST_GROUP ? withIt : null;

/** Keeps only the conditions that can be shown. */
export function showConditions(counts: Record<string, number>, asked: number) {
  return Object.fromEntries(
    Object.entries(counts).filter(([, count]) => showCondition(count, asked) !== null)
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The conditions chosen from the website's list. Anything written in notes or details is ignored.
 * Declarations were saved in two shapes: a list, or true and false by key.
 */
export function getChosenConditions(declaration: unknown): string[] {
  const conditions = isObject(declaration) ? declaration.conditions : null;
  const keys = Array.isArray(conditions)
    ? conditions.filter(isObject).map(({ conditionKey }) => String(conditionKey))
    : isObject(conditions)
      ? Object.keys(conditions).filter((key) => conditions[key] === true)
      : [];
  return [...new Set(keys)].filter((key) => CONDITION_KEYS.has(key));
}
