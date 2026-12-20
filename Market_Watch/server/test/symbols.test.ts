import { describe, expect, it } from "vitest";
import { isWellFormedSymbol, parseSymbolList } from "../src/symbols.js";

describe("parseSymbolList", () => {
  it("splits on commas/spaces, upper-cases and de-duplicates", () => {
    expect(parseSymbolList(" aapl, msft  tsla,AAPL;;goog ")).toEqual(["AAPL", "MSFT", "TSLA", "GOOG"]);
  });
  it("returns [] for blank input", () => expect(parseSymbolList(" ,  ")).toEqual([]));
});

describe("isWellFormedSymbol", () => {
  it.each(["AAPL", "BRK-B", "BRK.B", "SHOP.TO", "7203.T", "^GSPC", "EURUSD=X", "ES=F", "BTC-USD"])(
    "accepts %s",
    (s) => expect(isWellFormedSymbol(s)).toBe(true),
  );
  it.each(["", "aapl", "AA PL", "$AAPL", "-AAPL", "A".repeat(16), "<script>"])(
    "rejects %s",
    (s) => expect(isWellFormedSymbol(s)).toBe(false),
  );
});
