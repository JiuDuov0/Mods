import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: ".",
  testMatch: ["tests/e2e/**/*.spec.ts", "checks/**/*.spec.ts"],
  timeout: 120000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
    channel: "chrome",
    screenshot: "off",
    trace: "off",
  },
  webServer: {
    command: "npm run preview -- --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
    timeout: 60000,
  },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"] } }],
});
