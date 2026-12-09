const priceFormat = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const smallPriceFormat = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const compactFormat = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const axisFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const longDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const asOfTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export const formatPrice = (value: number) => (Math.abs(value) < 1 ? smallPriceFormat : priceFormat).format(value);
export const formatAxisPrice = (value: number) => axisFormat.format(value);
export const formatVolume = (value: number) => compactFormat.format(value);
export const formatPercent = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}%`;
export const formatSignedPrice = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatPrice(Math.abs(value))}`;

/** Trading days are calendar dates; parse them as local midnight, not UTC. */
export function tradingDate(date: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year!, month! - 1, day!);
}
export const formatShortDate = (date: string) => shortDate.format(tradingDate(date));
export const formatLongDate = (date: string) => longDate.format(tradingDate(date));

/** "As of 2:15 PM" while trading, "Close Dec 8" afterwards. */
export function formatQuoteTime(asOf: string, marketOpen: boolean): string {
  const date = new Date(asOf);
  return marketOpen ? `As of ${asOfTime.format(date)}` : `Close ${shortDate.format(date)}`;
}
