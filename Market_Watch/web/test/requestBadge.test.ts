import { describe, expect, it } from "vitest";
import { titleFor } from "../src/Root";
import { requestsLabel } from "../src/App";

describe("access-request count", () => {
  it("puts the waiting count in the tab title only when there is one", () => {
    expect(titleFor(undefined)).toBe("Market Watch");
    expect(titleFor(0)).toBe("Market Watch");
    expect(titleFor(3)).toBe("(3) Market Watch");
  });

  it("tells screen readers how many are waiting", () => {
    expect(requestsLabel(0)).toBe("Access requests");
    expect(requestsLabel(2)).toBe("Access requests, 2 waiting");
  });
});
