/** Turns typed "\n" text from an editor into real line breaks, everywhere in a content object. */
export function withRealNewlines<T>(value: T): T {
  if (typeof value === "string") return value.replace(/\\r\\n|\\n/g, "\n") as T;
  if (Array.isArray(value)) return value.map(withRealNewlines) as T;
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withRealNewlines(item)])
    ) as T;
  return value;
}

/** Ends every bullet the same way: if any is a full sentence, they all get a full stop. */
export function evenBullets(items: string[]) {
  const trimmed = items.map((item) => item.trim()).filter(Boolean);
  return trimmed.some((item) => /[.!?]$/.test(item))
    ? trimmed.map((item) => (/[.!?…]$/.test(item) ? item : `${item.replace(/[,;:]$/, "")}.`))
    : trimmed;
}

/** "1:1 Movement Session with Shruti" becomes "1:1 movement session with Shruti". */
export function sentenceCase(heading: string, names: string[]) {
  const keep = new Set(names.join(" ").split(/[\s,]+/));
  let first = /^[A-Za-z]/.test(heading);
  return heading.replace(/[A-Za-z][\w'’]*/g, (word) => {
    const starts = first;
    first = false;
    return starts || keep.has(word) || !/^[A-Z][a-z]/.test(word) ? word : word.toLowerCase();
  });
}
