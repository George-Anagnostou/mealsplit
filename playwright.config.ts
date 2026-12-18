/// <reference types="node" />
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const CI = !!process.env.CI;

// Tests run against a production build served by `vite preview`, the same
// artifact a static host would serve (including the service worker).
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    // The Go server serves the built app and the API, as on the X1.
    command: `npm run build && cd server && go build -o /tmp/mealsplit-e2e . && rm -f /tmp/mealsplit-e2e.db* && /tmp/mealsplit-e2e -addr 127.0.0.1:${PORT} -db /tmp/mealsplit-e2e.db -web ../dist`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !CI,
    timeout: 120_000,
  },
  projects: [
    { name: 'iphone-webkit', use: { ...devices['iPhone 14'] } },
    { name: 'android-chromium', use: { ...devices['Pixel 7'] } },
  ],
});
