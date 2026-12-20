/** Trimmed Yahoo quote payloads in the shape yahoo-finance2 returns them. */
export const yahooAAPL = {
  symbol: "AAPL",
  quoteType: "EQUITY",
  longName: "Apple Inc.",
  shortName: "Apple",
  currency: "USD",
  marketState: "REGULAR",
  regularMarketPrice: 200,
  regularMarketTime: new Date("2026-12-18T15:00:00Z"),
  regularMarketPreviousClose: 190,
  regularMarketChange: 10,
  regularMarketChangePercent: 5.263,
  regularMarketDayHigh: 201,
  regularMarketDayLow: 189.5,
  regularMarketVolume: 1_234_567,
  exchangeDataDelayedBy: 0,
};

export const yahooMSFT = {
  symbol: "MSFT",
  quoteType: "EQUITY",
  longName: "Microsoft Corporation",
  currency: "USD",
  marketState: "CLOSED",
  regularMarketPrice: 450,
  regularMarketTime: new Date("2026-12-18T21:00:00Z"),
  regularMarketPreviousClose: 455,
  regularMarketDayHigh: 456,
  regularMarketDayLow: 448,
  regularMarketVolume: 20_000_000,
  exchangeDataDelayedBy: 15,
};
