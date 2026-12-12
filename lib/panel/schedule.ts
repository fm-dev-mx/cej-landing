/** Pure helpers for the reschedule screen; dates are the device's local calendar. */
const pad = (n: number) => String(n).padStart(2, "0");

export function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function localTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + days));
}
/** Start instant from a local day and time; null when either is missing or invalid. */
export function windowStart(day: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time))
    return null;
  const d = new Date(`${day}T${time}`);
  return Number.isNaN(d.getTime()) ? null : d;
}
export function windowEnd(start: Date, minutes: number): Date {
  return new Date(start.getTime() + minutes * 60000);
}
/** «vie 18/12» for a local calendar date. */
export function chipDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d)
    .toLocaleDateString("es-MX", {
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
    })
    .replace(".", "");
}
export const DURATIONS = [
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 h" },
  { minutes: 90, label: "1 h 30" },
  { minutes: 120, label: "2 h" },
  { minutes: 180, label: "3 h" },
  { minutes: 240, label: "4 h" },
];
/** Current window length when it is one of the offered durations; 1 h otherwise. */
export function initialDuration(start?: string | null, end?: string | null) {
  if (!start || !end) return 60;
  const minutes = Math.round(
    (new Date(end).getTime() - new Date(start).getTime()) / 60000,
  );
  return DURATIONS.some((d) => d.minutes === minutes) ? minutes : 60;
}
export const REASONS = ["Cliente lo pidió", "Clima", "Planta", "Otro"] as const;
