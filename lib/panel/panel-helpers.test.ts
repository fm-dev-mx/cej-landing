import { describe, expect, it } from "vitest";
import { activeTab } from "@/components/panel/TabBar/TabBar";
import { agendaBlocks, shiftDate } from "./agenda";
import {
  addDays,
  initialDuration,
  localDate,
  windowEnd,
  windowStart,
} from "./schedule";
import { dayLabel, shortTime, todayIso, windowLabel } from "./time";

describe("activeTab", () => {
  it("maps each panel path to its bottom tab", () => {
    expect(activeTab("/panel")).toBe("hoy");
    expect(activeTab("/panel/pedidos/abc/reprogramar")).toBe("pedidos");
    expect(activeTab("/panel/cotizar")).toBe("nuevo");
    expect(activeTab("/panel/agenda")).toBe("agenda");
    // Clients, quotes and settings live under «Más».
    expect(activeTab("/panel/clientes/1")).toBe("mas");
    expect(activeTab("/panel/cotizaciones/1")).toBe("mas");
    expect(activeTab("/panel/configuracion")).toBe("mas");
  });
});

describe("time helpers (Ciudad Juárez)", () => {
  it("formats times and windows in Juárez time", () => {
    // 17:00 UTC is 10:00 in Juárez (UTC-7).
    expect(shortTime("2026-12-16T17:00:00Z")).toBe("10:00");
    expect(windowLabel("2026-12-16T17:00:00Z", "2026-12-16T18:00:00Z")).toMatch(
      /16\/12, 10:00–11:00$/,
    );
    expect(windowLabel("2026-12-16T17:00:00Z", null)).toMatch(/16\/12, 10:00$/);
  });
  it("gives today's Juárez date even when UTC already moved to tomorrow", () => {
    expect(todayIso(new Date("2026-12-13T05:00:00Z"))).toBe("2026-12-12");
    expect(dayLabel("2026-12-15")).toMatch(/15\/12/);
  });
});

describe("schedule helpers", () => {
  it("adds days across a month end", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
  it("rejects a missing time and computes the end from the duration", () => {
    expect(windowStart("2026-12-15", "")).toBeNull();
    expect(windowStart("", "10:00")).toBeNull();
    const start = windowStart("2026-12-15", "10:00")!;
    expect(localDate(start)).toBe("2026-12-15");
    expect(windowEnd(start, 90).getTime() - start.getTime()).toBe(90 * 60000);
  });
  it("keeps an offered duration and falls back to 1 h otherwise", () => {
    expect(initialDuration()).toBe(60);
    expect(
      initialDuration("2026-12-15T17:00:00Z", "2026-12-15T19:00:00Z"),
    ).toBe(120);
    expect(
      initialDuration("2026-12-15T17:00:00Z", "2026-12-15T17:45:00Z"),
    ).toBe(60);
  });
});

describe("agenda helpers", () => {
  it("groups consecutive empty days into one line", () => {
    const busy: Record<string, string[]> = {
      "2026-12-16": ["P-1"],
      "2026-12-17": ["P-2"],
    };
    const dates = [
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
    ];
    expect(agendaBlocks(dates, (d) => busy[d] ?? [])).toEqual([
      { kind: "empty", from: "2026-12-15", to: "2026-12-15" },
      { kind: "day", date: "2026-12-16", items: ["P-1"] },
      { kind: "day", date: "2026-12-17", items: ["P-2"] },
      { kind: "empty", from: "2026-12-18", to: "2026-12-19" },
    ]);
  });
  it("shifts dates by whole days", () => {
    expect(shiftDate("2026-12-28", 7)).toBe("2027-01-04");
    expect(shiftDate("2026-12-01", -1)).toBe("2026-11-30");
  });
});
