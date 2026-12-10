const dateTime = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
// WHY: date-only ISO strings parse as UTC midnight and would shift a day west of UTC
const dateOnly = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});
const currency = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const relative = new Intl.RelativeTimeFormat("de", { numeric: "auto", style: "short" });

export function formatDate(iso: string): string {
  return (iso.length === 10 ? dateOnly : dateTime).format(new Date(iso));
}

export function formatCurrency(amount: number): string {
  return currency.format(amount);
}

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

export function formatRelative(iso: string, now = Date.now()): string {
  const seconds = (new Date(iso).getTime() - now) / 1000;
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return "gerade eben";
}

const dayTime = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function formatDateTime(iso: string): string {
  return dayTime.format(new Date(iso));
}

const number = new Intl.NumberFormat("de-DE");

export function formatNumber(value: number): string {
  return number.format(value);
}
