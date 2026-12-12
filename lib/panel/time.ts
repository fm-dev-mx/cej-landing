/** Ciudad Juárez is the business time zone for every date the panel shows. */
export const PANEL_TZ = "America/Ciudad_Juarez";

/** «mié 16/12, 10:00» in Juárez time. */
export function shortDateTime(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("es-MX", {
    timeZone: PANEL_TZ,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  });
  return `${day.replace(".", "")}, ${shortTime(iso)}`;
}

/** «10:00» in Juárez time, 24 h. */
export function shortTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-MX", {
    timeZone: PANEL_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** «mié 16/12, 10:00–11:00»; the end only shows its time when it is the same day. */
export function windowLabel(start: string, end: string | null): string {
  if (!end) return shortDateTime(start);
  return `${shortDateTime(start)}–${shortTime(end)}`;
}

/** Today's date (YYYY-MM-DD) in Juárez. */
export function todayIso(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PANEL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** A calendar date (YYYY-MM-DD) as «mar 15/12». */
export function dayLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`)
    .toLocaleDateString("es-MX", {
      timeZone: PANEL_TZ,
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
    })
    .replace(".", "");
}
