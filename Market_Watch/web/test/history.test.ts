import { describe, expect, it } from "vitest";
import { buildChart, formatPointTime, nearestIndex, niceStep, yScale, type HistoryData } from "../src/lib/history";

const box = { width: 600, height: 300, left: 0, right: 60, top: 10, bottom: 30 };

describe("chart scales", () => {
  it("picks nice steps", () => {
    expect(niceStep(6.5, 4)).toBe(2);
    expect(niceStep(100, 4)).toBe(25);
    expect(niceStep(0.3, 4)).toBe(0.1);
  });
  it("y scale covers the data with round ticks", () => {
    const s = yScale([336.1, 342.59]);
    expect(s.min).toBeLessThanOrEqual(336.1);
    expect(s.max).toBeGreaterThanOrEqual(342.59);
    expect(s.ticks[0]).toBe(s.min);
    expect(s.ticks.at(-1)).toBe(s.max);
  });
  it("handles a flat series", () => {
    const s = yScale([5, 5]);
    expect(s.max).toBeGreaterThan(s.min);
  });
});

const oneDay = (times: string[], prev: number | null = 100): Pick<HistoryData, "points" | "session" | "previousClose" | "range"> => ({
  range: "1D",
  session: { start: "2026-12-21T14:30:00.000Z", end: "2026-12-21T21:00:00.000Z" },
  previousClose: prev,
  points: times.map((t, i) => ({ t, p: 100 + i })),
});

describe("buildChart", () => {
  it("1D uses a time axis over the whole session with hour labels 10, 12, 2, 4", () => {
    const g = buildChart(oneDay(["2026-12-21T14:30:00Z", "2026-12-21T17:45:00Z"]), box);
    expect(g.xs[0]).toBe(0);
    expect(g.xs[1]).toBeCloseTo(270); // halfway through 9:30–16:00 on a 540px plot
    expect(g.xTicks.map((t) => t.label)).toEqual(["10 AM", "12 PM", "2 PM", "4 PM"]);
    expect(g.prevY).not.toBeNull();
  });

  it("breaks the 1D line at missing minutes", () => {
    const g = buildChart(oneDay(["2026-12-21T14:30:00Z", "2026-12-21T14:31:00Z", "2026-12-21T14:40:00Z", "2026-12-21T14:41:00Z"]), box);
    expect(g.line.match(/M/g)).toHaveLength(2);
    expect(g.area.match(/Z/g)).toHaveLength(2);
  });

  it("longer ranges space points evenly and label period boundaries", () => {
    const pts = ["2026-10-30T13:30:00Z", "2026-11-02T14:30:00Z", "2026-11-30T14:30:00Z", "2026-12-01T14:30:00Z"];
    const g = buildChart({ range: "6M", session: null, previousClose: null, points: pts.map((t, i) => ({ t, p: i + 1 })) }, box);
    expect(g.xs).toEqual([0, 180, 360, 540]);
    expect(g.xTicks.map((t) => t.label)).toEqual(["Nov", "Dec"]);
    expect(g.prevY).toBeNull();
    expect(g.line.match(/M/g)).toHaveLength(1);
  });

  it("thins labels to the requested maximum", () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({ t: new Date(Date.UTC(1990 + i, 5, 1)).toISOString(), p: i + 1 }));
    const g = buildChart({ range: "MAX", session: null, previousClose: null, points: pts }, box, 6);
    expect(g.xTicks.length).toBeLessThanOrEqual(6);
  });
});

describe("helpers", () => {
  it("finds the nearest point", () => {
    expect(nearestIndex([0, 10, 20], 14)).toBe(1);
    expect(nearestIndex([0, 10, 20], 16)).toBe(2);
    expect(nearestIndex([], 5)).toBe(-1);
  });
  it("formats point times in New York time", () => {
    expect(formatPointTime("2026-12-21T19:35:00Z", "1D")).toBe("2:35 PM ET");
    expect(formatPointTime("2026-12-21T14:30:00Z", "1Y")).toBe("Dec 21, 2026");
  });
});
