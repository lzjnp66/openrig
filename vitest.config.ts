import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 15000,
    include: ["packages/*/test/**/*.test.ts", "runtimes/parity/**/*.test.ts"],
  },
});
