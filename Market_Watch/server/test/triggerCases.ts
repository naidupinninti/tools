/**
 * One table of trigger cases shared by the server tests and the browser tests
 * (web/test/triggers.test.ts imports this file), so both rule sets stay identical.
 */
export const TRIGGER_CASES: { side: "long" | "short"; kind: "stop" | "target"; level: number; price: number; hit: boolean }[] = [
  { side: "long", kind: "stop", level: 100, price: 99.99, hit: true },
  { side: "long", kind: "stop", level: 100, price: 100, hit: true },
  { side: "long", kind: "stop", level: 100, price: 100.01, hit: false },
  { side: "long", kind: "target", level: 120, price: 120.01, hit: true },
  { side: "long", kind: "target", level: 120, price: 120, hit: true },
  { side: "long", kind: "target", level: 120, price: 119.99, hit: false },
  { side: "short", kind: "stop", level: 120, price: 120.01, hit: true },
  { side: "short", kind: "stop", level: 120, price: 120, hit: true },
  { side: "short", kind: "stop", level: 120, price: 119.99, hit: false },
  { side: "short", kind: "target", level: 100, price: 99.99, hit: true },
  { side: "short", kind: "target", level: 100, price: 100, hit: true },
  { side: "short", kind: "target", level: 100, price: 100.01, hit: false },
];
