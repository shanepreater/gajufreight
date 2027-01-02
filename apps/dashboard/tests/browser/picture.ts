import { type Page, expect } from '@playwright/test';

// For scripts/pictures, which has no Playwright of its own.
export { chromium, devices } from '@playwright/test';

/**
 * A picture of the whole page. The practice frame and the "Coming soon" marker are fixed to the window,
 * so the window is made as tall as the page: Playwright's `fullPage` would leave them partway down.
 * Only practice mode has the frame, so looking for it first also keeps real data out of the pictures.
 */
export async function picture(page: Page, path: string) {
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const whole = { ...size, height: Math.max(height, size.height) };
  await page.setViewportSize(whole);
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.locator('.practice-frame').boundingBox(), `${path}: the frame isn't round the whole picture`).toEqual({ x: 0, y: 0, ...whole });
  await page.screenshot({ path, animations: 'disabled' });
  await page.setViewportSize(size);
}

/** Whatever the browser complains about. */
export function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}
