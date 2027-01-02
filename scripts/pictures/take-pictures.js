// Pictures of dashboard pages in practice mode, for a PR: in each language and with longer text, on a desktop and a phone.
//   npm start --prefix scripts/pictures -- http://localhost:3001 / /coming-soon/join/company
// Local only (no CI minutes). Uses the dashboard's Playwright. Pictures go to ./screenshots (git-ignored).
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, devices, picture, watch } from '../../apps/dashboard/tests/browser/picture.ts';

const shotsDir = join(import.meta.dirname, 'screenshots');
const [address, ...pages] = process.argv.slice(2);
if (!address || !pages.length) {
  console.error('Usage: npm start --prefix scripts/pictures -- <address> <pages…>');
  process.exit(1);
}
rmSync(shotsDir, { recursive: true, force: true }); // so none are left from last time

const LOOKS = [
  { name: 'en', locale: 'en-GB' },
  { name: 'ja', locale: 'ja-JP' },
  { name: 'fr-dark', locale: 'fr-FR', colorScheme: 'dark' },
  { name: 'long', locale: 'en-GB', stretched: true },
];
const SIZES = { desktop: devices['Desktop Chrome'], phone: devices['Pixel 7'] };

const browser = await chromium.launch();
const problems = [];
await Promise.all(LOOKS.map(async ({ name, stretched, ...look }) => {
  for (const [size, device] of Object.entries(SIZES)) {
    const context = await browser.newContext({ ...device, ...look, baseURL: address });
    if (stretched) await context.addInitScript(() => sessionStorage.setItem('gf-stretched', '1'));
    for (const path of pages) {
      const page = await context.newPage();
      const file = `${path.replace(/^\//, '').replaceAll('/', '-') || 'home'}-${name}-${size}`;
      const complaints = watch(page);
      try {
        await page.goto(path);
        await page.locator('main h1').waitFor();
        await page.waitForFunction(() => !document.querySelector('.skeleton')); // still loading
        await page.evaluate(() => document.fonts.ready);
        const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (extra > 0) complaints.push(`${extra}px wider than the screen`);
        await picture(page, join(shotsDir, `${file}.png`));
      } catch (error) {
        complaints.push(String(error));
      }
      problems.push(...complaints.map((each) => `${file}: ${each}`));
      await page.close();
    }
    await context.close();
  }
}));
await browser.close();

if (problems.length) {
  console.error(`✗ pictures: ${problems.length} problems\n${problems.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`✓ pictures: ${pages.length * LOOKS.length * 2} in scripts/pictures/screenshots/`);
}
