import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:3100", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      AUTH_SECRET: "local-playwright-only-secret-not-for-production",
      AUTH_TRUST_HOST: "true",
      AUTH_GOOGLE_ID: "playwright-placeholder",
      AUTH_GOOGLE_SECRET: "playwright-placeholder",
      ALLOWED_EMAIL: "test@example.invalid",
    },
  },
});
