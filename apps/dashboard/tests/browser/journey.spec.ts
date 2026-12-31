import { type Page, type TestInfo, expect, test } from '@playwright/test';
import english from '../../src/messages/en-gb.json' with { type: 'json' };
import french from '../../src/messages/fr-fr.json' with { type: 'json' };
import japanese from '../../src/messages/ja-jp.json' with { type: 'json' };

const RUNS = [
  { name: 'English', locale: 'en-GB', words: english, stretched: false },
  { name: 'Japanese', locale: 'ja-JP', words: japanese, stretched: false },
  { name: 'French', locale: 'fr-FR', words: french, stretched: false },
  { name: 'text a third longer', locale: 'en-GB', words: english, stretched: true },
];

/** Nothing runs off the screen, and the practice banner is on it. Keeps a picture in each colour scheme. */
async function check(page: Page, info: TestInfo, screen: string) {
  await expect(page.locator('.practice-bar')).toBeInViewport();
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${screen} is wider than the screen`).toBeLessThanOrEqual(0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('.app-head').getByRole('link', { name: 'GajuFreight', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${screen}-${colorScheme}.png`), fullPage: true, animations: 'disabled' });
  }
}

for (const { name, locale, words, stretched } of RUNS) {
  test.describe(name, () => {
    test.use({ locale });

    test('from the list to a request that is final', async ({ page }, info) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (['error', 'warning'].includes(message.type())) problems.push(message.text());
      });
      page.on('pageerror', (error) => problems.push(error.message));
      if (stretched) await page.addInitScript(() => sessionStorage.setItem('gf-stretched', '1'));

      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1, name: words['shipments.title'] })).toBeVisible();
      await expect(page.getByRole('table').getByRole('link')).toHaveCount(4);
      await check(page, info, '1-shipments');

      const menu = page.getByRole('button', { name: words['menu.title'] });
      await menu.click();
      const languages = page.getByRole('group', { name: words['language.picker'] });
      await expect(languages.getByRole('button', { pressed: true })).toBeVisible();
      await check(page, info, '1-menu');
      const [button, panel] = [await menu.boundingBox(), await page.locator('.menu-panel').boundingBox()];
      expect(panel?.y, 'the menu opens under its button, clear of the practice bar')
        .toBeGreaterThanOrEqual((button?.y ?? 0) + (button?.height ?? 0));
      await languages.getByRole('button', { pressed: true }).click();
      await expect(languages).toBeHidden();
      await expect(menu).toBeFocused();


      await page.getByRole('table').getByRole('link').nth(2).click();
      await expect(page.locator('.timeline li').first()).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      await check(page, info, '2-shipment');

      await page.goto('/request-quotes');
      await expect(page.locator('form')).toBeVisible();
      await check(page, info, '3-request');
      await page.locator('form button[type=submit]').click();

      const signIt = page.getByRole('button', { name: words['practice.sign'] });
      await expect(signIt).toBeVisible();
      await check(page, info, '4-sign');
      await signIt.click();
      await expect(page.getByText(words['sign.stage.submitted']).first()).toBeVisible();
      await check(page, info, '5-sent');
      await expect(page.getByText(words['sign.request.done']).first()).toBeVisible({ timeout: 20_000 });
      await check(page, info, '6-final');

      await page.getByRole('link', { name: words['action.view'] }).click();
      await expect(page.locator('.timeline li').first()).toBeVisible();
      await check(page, info, '7-new-shipment');
      expect(problems).toEqual([]);
    });
  });
}
