import { defineConfig, devices } from '@playwright/test'
import { E2E_ORIGIN } from './e2e/constants'
import { e2eProcessEnv } from './e2e/env'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: E2E_ORIGIN,
    // Most regression scenarios use the existing all-posts preference. The
    // launch-ux suite clears this to exercise genuinely new visitors.
    storageState: {
      cookies: [],
      origins: [
        { origin: E2E_ORIGIN, localStorage: [{ name: 'adhx-theater-types', value: '[]' }] },
      ],
    },
    viewport: { width: 1440, height: 900 },
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // The design-parity captures run against their own seeded server
      // (`pnpm parity:capture`), not the e2e one.
      testIgnore: ['**/mobile-webkit.spec.ts', '**/parity/**'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'webkit-mobile',
      testMatch: [
        '**/mobile-webkit.spec.ts',
        '**/email-sign-in.spec.ts',
        '**/friends-reliability.spec.ts',
        '**/friends-invite.spec.ts',
        '**/friends-deliveries.spec.ts',
        '**/review-reliability.spec.ts',
      ],
      use: { ...devices['iPhone 13'], browserName: 'webkit' },
    },
  ],
  webServer: {
    command: 'pnpm exec tsx e2e/serve.ts',
    url: `${E2E_ORIGIN}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: Object.fromEntries(
      Object.entries(e2eProcessEnv()).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
  },
})
