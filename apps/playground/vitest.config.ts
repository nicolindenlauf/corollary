import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

// The playground's build setup, its tests in headless Chromium: the engine runs as it does on a
// page, its calculation workers real module workers (see test/support.ts).
export default mergeConfig(
  viteConfig,
  defineConfig({
    // Bundled before the tests start: one found while they run reloads the page under them.
    optimizeDeps: {
      include: [
        "@nico.lindenlauf/tare",
        "@nico.lindenlauf/tare/react",
        "@tanstack/react-virtual",
        "react",
        "react-dom/client",
        "vitest-browser-react",
      ],
    },
    test: {
      include: ["test/**/*.test.{ts,tsx}", "readme/**/*.test.tsx"],
      browser: {
        enabled: true,
        headless: true,
        provider: playwright(),
        instances: [{ browser: "chromium" }],
        viewport: { width: 1500, height: 1000 },
      },
      testTimeout: 30_000,
    },
  }),
);
