import { describe, expect, it } from "vitest";
import { checkLevels, parseLevelInput } from "../src/lib/levels";

describe("checkLevels", () => {
  it("LONG: stop < price < target is clean", () => {
    expect(checkLevels("long", 100, 90, 110)).toEqual({ errors: [], warnings: [] });
  });
  it("LONG: stop >= target is an error", () => {
    expect(checkLevels("long", 100, 110, 110).errors).toHaveLength(1);
  });
  it("LONG: already-breached levels warn but don't block", () => {
    const r = checkLevels("long", 100, 100.5, 110); // stop above price = already breached
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });
  it("LONG: target just below price only warns", () => {
    const r = checkLevels("long", 100, null, 99.5);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });
  it("SHORT: stop > price > target is clean; reversed is an error", () => {
    expect(checkLevels("short", 100, 110, 90)).toEqual({ errors: [], warnings: [] });
    expect(checkLevels("short", 100, 90, 110).errors).toHaveLength(1);
  });
  it("SHORT: breached stop warns", () => {
    expect(checkLevels("short", 100, 99, null).warnings).toHaveLength(1);
  });
  it("no breach warnings without a current price", () => {
    expect(checkLevels("long", null, 200, null)).toEqual({ errors: [], warnings: [] });
  });
});

describe("parseLevelInput", () => {
  it("blank -> null, positive number -> number, junk -> invalid", () => {
    expect(parseLevelInput("  ")).toBeNull();
    expect(parseLevelInput("12.5")).toBe(12.5);
    expect(parseLevelInput("-1")).toBe("invalid");
    expect(parseLevelInput("0")).toBe("invalid");
    expect(parseLevelInput("abc")).toBe("invalid");
  });
});
