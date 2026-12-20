import { defineConfig } from "vitest/config";

// One test command for the whole repo: `npm test`.
export default defineConfig({
  test: {
    include: ["server/test/**/*.test.ts", "web/test/**/*.test.ts"],
    environment: "node",
  },
});
