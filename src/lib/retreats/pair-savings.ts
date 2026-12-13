export function pairSavings(single: number, pair: number) {
  const saving = 2 * single - pair;
  if (!(saving > 0 && pair > 0)) return "";
  const each = saving % 2 === 0;
  const value = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: 0,
  }).format(saving / (each ? 200 : 100));
  return `Book together and save ${value} ${each ? "each" : "in total"}`;
}
