/**
 * Validates a stop/target setup before saving.
 * Errors block saving; warnings (level already breached) don't.
 */
import type { Side } from "./types";

export interface LevelCheck {
  errors: string[];
  warnings: string[];
}

export function parseLevelInput(raw: string): number | null | "invalid" {
  const t = raw.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : "invalid";
}

export function checkLevels(
  side: Side,
  price: number | null,
  stop: number | null,
  target: number | null,
): LevelCheck {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (stop !== null && target !== null) {
    if (side === "long" && stop >= target) errors.push("For a LONG position the stop must be below the target.");
    if (side === "short" && stop <= target) errors.push("For a SHORT position the stop must be above the target.");
  }

  if (price !== null) {
    if (stop !== null) {
      const breached = side === "long" ? stop >= price : stop <= price;
      if (breached) warnings.push(`Stop ${stop} is already breached at the current price ${price}; it will fire on the next check.`);
    }
    if (target !== null) {
      const breached = side === "long" ? target <= price : target >= price;
      if (breached) warnings.push(`Target ${target} is already reached at the current price ${price}; it will fire on the next check.`);
    }
  }
  return { errors, warnings };
}
