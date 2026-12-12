/** Agenda blocks: a day with deliveries, or a run of consecutive empty days on one line. */
export type AgendaBlock<T> =
  | { kind: "day"; date: string; items: T[] }
  | { kind: "empty"; from: string; to: string };

export function agendaBlocks<T>(
  dates: string[],
  itemsOf: (date: string) => T[],
): AgendaBlock<T>[] {
  const blocks: AgendaBlock<T>[] = [];
  for (const date of dates) {
    const items = itemsOf(date);
    const last = blocks.at(-1);
    if (items.length) blocks.push({ kind: "day", date, items });
    else if (last?.kind === "empty") last.to = date;
    else blocks.push({ kind: "empty", from: date, to: date });
  }
  return blocks;
}

/** YYYY-MM-DD shifted by whole days (UTC noon avoids DST edges). */
export function shiftDate(date: string, days: number): string {
  return new Date(new Date(`${date}T12:00:00Z`).getTime() + days * 86400000)
    .toISOString()
    .slice(0, 10);
}
