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

/** Whatever the browser complains about. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/** After a link is followed, the new page's title can be seen: the practice bar isn't over it. */
async function arrived(page: Page) {
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeFocused();
  const [bar, box] = [await page.locator('.practice-bar').boundingBox(), await title.boundingBox()];
  expect(box?.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
}

/** Nothing runs off the screen, and the practice markers stay on its edges. Keeps a picture in each colour scheme. */
async function check(page: Page, info: TestInfo, screen: string) {
  await expect(page.locator('.practice-bar')).toBeInViewport();
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${screen} is wider than the screen`).toBeLessThanOrEqual(0);
  const height = await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); return document.documentElement.scrollHeight; });
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  expect(await page.locator('.practice-frame').boundingBox(), `${screen}: the frame isn't on the edges`).toEqual({ x: 0, y: 0, ...size });
  await expect(page.locator('.practice-bar')).toBeInViewport({ ratio: 1 });
  // Pictured in a window as tall as the page: the frame is drawn for the window, not the page.
  await page.setViewportSize({ ...size, height: Math.max(height, size.height) });
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('.app-head').getByRole('link', { name: 'GajuFreight', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${screen}-${colorScheme}.png`), fullPage: true, animations: 'disabled' });
  }
  await page.setViewportSize(size);
}

/** What a person does in practice mode: change company, open a job from the list, and sign. */
function driver(page: Page, info: TestInfo, words: typeof english) {
  const menu = page.locator('.app-menu > button');
  const become = async (company: string) => {
    await menu.click();
    await page.locator('.menu-panel').getByRole('button', { name: company }).click();
    await expect(menu).toContainText(company);
  };
  const act = (label: string) => page.locator('.queue').getByRole('link', { name: label }).last().click();
  /** Signs, waits until it's final, and goes where the page leads next. */
  const signIt = async (kind: 'quote' | 'accept' | 'book' | 'confirm' | 'scanIn' | 'deliver', next: string) => {
    const button = page.getByRole('button', { name: words['practice.sign'] });
    await expect(button).toBeVisible();
    await arrived(page);
    await check(page, info, `sign-${kind}`);
    await button.click();
    await page.clock.fastForward(7000); // past the block and to final, which the first test waits for
    await expect(page.getByRole('heading', { name: words[`sign.${kind}.done`] })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('link', { name: next }).last().click();
  };
  return { become, act, signIt };
}

for (const { name, locale, words, stretched } of RUNS) {
  test.describe(name, () => {
    test.use({ locale });

    test('from the list to a request that is final', async ({ page }, info) => {
      const problems = watch(page);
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
      await arrived(page);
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

    test('from a quote to a confirmed booking', async ({ page }, info) => {
      const problems = watch(page);
      if (stretched) await page.addInitScript(() => sessionStorage.setItem('gf-stretched', '1'));
      const { become, act, signIt } = driver(page, info, words);
      test.setTimeout(60_000); // 22 full-page pictures
      await page.clock.install();
      await page.goto('/');
      await become('Tasman');
      await act(words['todo.quote.action']);
      await expect(page.locator('#price')).toBeVisible();
      await expect(page.locator('form')).toContainText('30');
      await check(page, info, '1-quote');
      // From a little way down, where the next page's title would be just under the practice bar.
      await page.evaluate(() => window.scrollTo(0, window.innerWidth < 640 ? 180 : 115));
      await page.locator('form button[type=submit]').evaluate((button: HTMLElement) => button.click());
      await signIt('quote', words['action.view']);
      await expect(page.getByRole('article')).toBeVisible();
      await arrived(page);
      await check(page, info, '2-quoted');

      await become('Aroha');
      await expect(page.getByRole('article').getByRole('button')).toBeVisible();
      await check(page, info, '3-compare');
      await page.getByRole('article').getByRole('button').click();
      await signIt('accept', words['todo.book.action']);
      const pay = page.getByRole('complementary').getByRole('button');
      await expect(pay).toBeEnabled();
      await expect(page.getByRole('region', { name: words['book.goods'] }).locator('.mono')).toHaveCount(4);
      await arrived(page);
      await check(page, info, '4-book');
      await pay.click();
      await signIt('book', words['action.view']);
      await expect(page.locator('.timeline li').first()).toBeVisible();
      await check(page, info, '5-booked');

      await become('Tasman');
      await page.locator('.alert').getByRole('link', { name: words['todo.confirm.action'] }).click();
      await expect(pay).toBeEnabled();
      await check(page, info, '6-confirm');
      await pay.click();
      await signIt('confirm', words['action.view']);
      await expect(page.locator('.page-head .badge')).toContainText(words['status.Funded']);
      await check(page, info, '7-confirmed');
      expect(problems).toEqual([]);
    });

    test('from a scan-in to a delivery paid in full', async ({ page }, info) => {
      const problems = watch(page);
      if (stretched) await page.addInitScript(() => sessionStorage.setItem('gf-stretched', '1'));
      const { become, act, signIt } = driver(page, info, words);
      const all = () => page.getByRole('button', { name: words['scan.all'] });
      const send = () => page.locator('main .btn.primary.block');

      test.setTimeout(60_000);
      await page.clock.install();
      await page.goto('/');
      await become('Maasvlakte');
      await act(words['todo.scanIn.action']);
      await expect(page.getByRole('checkbox')).toHaveCount(3);
      await arrived(page);
      await page.getByRole('checkbox').first().check();
      await page.locator('#label').fill('3');
      await page.locator('#label').press('Enter');
      await expect(page.getByRole('checkbox').nth(2)).toBeChecked();
      await check(page, info, '1-scan-short');
      await all().click();
      await check(page, info, '2-scan');
      await send().click();
      await signIt('scanIn', words['action.view']);
      await expect(page.locator('.payments li.paid')).toHaveCount(2);
      await check(page, info, '3-scanned');

      await become('Lindqvist');
      const code = page.locator('.tracking-widest');
      await expect(code).toHaveText(/^\d{3} \d{3}$/);
      const digits = await code.innerText();
      await check(page, info, '4-customer');
      await page.goto('/');
      await expect(page.locator('.queue li')).toHaveCount(2);
      await check(page, info, '5-customer-list');

      await become('Brabant');
      await act(words['todo.deliver.action']);
      await all().click();
      await page.getByRole('button', { name: words['deliver.noCode'] }).click();
      await check(page, info, '6-deliver-no-code');
      await page.getByRole('button', { name: words['deliver.enterCode'] }).click();
      await page.locator('#code').fill(digits);
      await check(page, info, '7-deliver');
      await send().click();
      await signIt('deliver', words['action.view']);
      await expect(page.locator('.payments li.paid')).toHaveCount(3);
      await arrived(page);
      await check(page, info, '8-paid-out');

      await become('Lindqvist');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(words['track.delivered']);
      await expect(code).toHaveCount(0);
      await check(page, info, '9-customer-delivered');
      expect(problems).toEqual([]);
    });

    test('through every screen that is coming soon', async ({ page }, info) => {
      const problems = watch(page);
      if (stretched) await page.addInitScript(() => sessionStorage.setItem('gf-stretched', '1'));
      test.setTimeout(90_000);
      await page.goto('/');
      await page.locator('.app-foot').getByRole('link').click();
      await arrived(page);
      await check(page, info, 'soon');
      const screens = await page.locator('.queue a').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
      expect(screens.length).toBeGreaterThan(0);
      for (const screen of screens) {
        await page.goto(screen);
        await expect(page.locator('main fieldset').first()).toBeVisible();
        const parts = await page.locator('main .app-nav a').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
        for (const part of parts) {
          if (part !== screen) { // it opens on the first
            await page.locator(`main .app-nav a[href="${part}"]`).click();
            await arrived(page);
          }
          await expect(page.locator('main .app-nav a[aria-current]')).toHaveAttribute('href', part);
          for (const end of [0, 1e6]) { // at the top and the bottom
            await page.evaluate((y) => window.scrollTo(0, y), end);
            await expect(page.locator('.soon-marker')).toBeInViewport({ ratio: 1 });
          }
          await check(page, info, part.slice(1).replaceAll('/', '-'));
        }
      }
      expect(problems).toEqual([]);
    });
  });
}
