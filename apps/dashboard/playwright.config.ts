import { defineConfig, devices } from '@playwright/test';

// Runs on this machine, not in CI, to keep Actions minutes low. Uses practice mode on port
// 3001 if it's already there: the local stack's container tests the real security policy.
export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  forbidOnly: true,
  use: { baseURL: 'http://localhost:3001', trace: 'retain-on-failure' },
  webServer: { command: 'npm run practice', url: 'http://localhost:3001', reuseExistingServer: true },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
