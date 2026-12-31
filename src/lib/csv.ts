/** One CSV cell. A leading quote stops a spreadsheet running the text as a formula. */
export function toCsvCell(value: string) {
  const safe = /^\s*[=+@\-\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Starts with a byte order mark, so Excel reads accents and emoji correctly. */
export const toCsv = (rows: string[][]) =>
  `\uFEFF${rows.map((row) => row.map(toCsvCell).join(",")).join("\r\n")}`;
