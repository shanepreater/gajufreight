#!/usr/bin/env node
// Loads every wireframe, in each of its states (and the brand colour chart), in a real browser
// at phone, tablet and desktop widths, in light and dark, and checks the ux-designer basics: no horizontal
// page scroll, no cut-off tables or fields, internal links and anchors resolve, controls and images are labelled,
// touch targets are at least 44 px, rendered text meets WCAG AA contrast (help pop-ups
// included), every app header has a Feedback button and an app footer beside it, and
// every help button opens a real pop-up. It then checks that text a third longer still fits
// on the page, as other languages need (ADR 0024). That last check skips pop-ups, text cut off by
// height, and long single words or Japanese line breaks.
// Local only (no CI minutes). Screenshots go to ./screenshots (git-ignored).
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const pagesDir = resolve(here, '../../docs/wireframes');
const chartPage = resolve(here, '../../docs/brand/colour-chart.html');
const SCHEMES = ['light', 'dark'];
const shotsDir = join(here, 'screenshots');
const WIDTHS = [390, 768, 1280];
const MIN_TARGET = 44;

// Runs inside the page: returns a list of problems found on it.
// With popovers = true it opens every pop-up and checks only the text inside them.
function auditPage({ minTarget, popovers, product }) {
  const problems = [];
  if (popovers) {
    for (const p of document.querySelectorAll('[popover]')) { p.popover = 'manual'; p.showPopover(); }
  }
  // Contrast: every element with its own text, against the first opaque background
  // behind it. Disabled controls are exempt (WCAG 1.4.3); text on a gradient is skipped.
  const rgb = (c) => c.match(/[\d.]+/g).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const backdrop = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== 'none') return null;
      const c = rgb(cs.backgroundColor);
      if (c.length < 4 || c[3] === 1) return c;
    }
    return [255, 255, 255];
  };
  for (const el of document.querySelectorAll(popovers ? '[popover] *' : 'body *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !el.getClientRects().length || el.closest(':disabled, [aria-disabled="true"]')) continue;
    const cs = getComputedStyle(el);
    const bg = backdrop(el);
    if (!bg || cs.visibility === 'hidden') continue;
    const [hi, lo] = [lum(rgb(cs.color)), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    const min = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    if (ratio < min - 0.005) problems.push(`contrast ${ratio.toFixed(2)}:1 < ${min}:1 (${cs.color} on rgb(${bg.slice(0, 3)})): "${el.textContent.trim().slice(0, 40)}"`);
  }
  if (popovers) return { problems, links: [], ids: [] };
  const doc = document.documentElement;
  if (doc.scrollWidth > window.innerWidth + 1) problems.push(`page scrolls horizontally (${doc.scrollWidth}px > ${window.innerWidth}px)`);

  for (const el of product ? document.querySelectorAll('.table-wrap, input') : []) {
    if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) problems.push(`cut off (${el.scrollWidth}px in ${el.clientWidth}px): ${el.id || el.textContent.trim().slice(0, 40)}`);
  }

  const nameOf = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim();
  for (const el of document.querySelectorAll('img:not([alt])')) problems.push(`<img> without alt: ${el.outerHTML.slice(0, 60)}`);
  for (const el of document.querySelectorAll('[role="img"]')) {
    if (!el.getAttribute('aria-label')) problems.push(`role=img without aria-label: ${el.outerHTML.slice(0, 60)}`);
  }
  for (const el of document.querySelectorAll('input, select, textarea')) {
    const labelled = el.getAttribute('aria-label') || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.closest('label');
    if (!labelled) problems.push(`unlabelled ${el.tagName.toLowerCase()} #${el.id || '?'}`);
  }
  for (const el of document.querySelectorAll('button, a.btn')) {
    if (!nameOf(el)) problems.push(`control without an accessible name: ${el.outerHTML.slice(0, 60)}`);
  }
  // A labelled radio or checkbox's target is its label, so measure that instead.
  const target = (el) => (el.matches('input[type="radio"], input[type="checkbox"]') ? el.closest('label') ?? el : el);
  for (const head of product ? document.querySelectorAll('.app-head') : []) {
    const where = head.textContent.trim().slice(0, 30);
    if (!head.querySelector('a.feedback-btn[href]')) problems.push(`app header without a Feedback button: "${where}"`);
    if (!head.parentElement.querySelector(':scope > .app-foot')) problems.push(`app header without an app footer in the same frame: "${where}"`);
  }
  for (const el of document.querySelectorAll('[popovertarget]')) {
    const id = el.getAttribute('popovertarget');
    if (!document.getElementById(id)?.hasAttribute('popover')) problems.push(`popovertarget "${id}" is not a popover on this page`);
  }
  for (const el of document.querySelectorAll('.btn, .help, .app-foot summary, input:not([type="range"]), select')) {
    const box = target(el).getBoundingClientRect();
    if (box.width && box.height < minTarget) problems.push(`touch target ${Math.round(box.height)}px < ${minTarget}px: ${nameOf(el).slice(0, 30) || el.id}`);
  }
  const links = [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
  return { problems, links, ids: [...document.querySelectorAll('[id]')].map((e) => e.id) };
}

// Runs inside the page: makes every text about a third longer (short labels more, as translations
// do), then returns any that runs off the page or is cut off.
function auditLongText() {
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode, text = node.data.trim();
    if (!/[a-z]{2}/i.test(text) || node.parentElement.closest('style, script, svg, code, .mono')) continue;
    const words = text.split(/\s+/), extra = Math.ceil(text.length * (text.length < 20 ? 0.6 : 0.35));
    let more = '';
    for (let i = 0; more.length < extra; i++) more += ` ${words[i % words.length]}`;
    node.data = node.data.trimEnd() + more.slice(0, extra + 1) + node.data.match(/\s*$/)[0];
  }
  const problems = document.documentElement.scrollWidth > window.innerWidth + 1 ? ['the page scrolls sideways'] : [];
  for (const el of document.querySelectorAll('body *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.closest('[popover], .visually-hidden, .sr-only')) continue;
    const box = el.getBoundingClientRect();
    const range = document.createRange(); // text can run past its own element
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    const heads = el.closest('thead'); // phones hide table headings, except from screen readers
    if (box.width <= 1 || box.height <= 1 || (heads && getComputedStyle(heads).clipPath !== 'none')) continue;
    const cut = getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1;
    if (Math.max(box.right, text.right) > window.innerWidth + 1 || Math.min(box.left, text.left) < -1 || cut) problems.push(`"${el.textContent.trim().slice(0, 40)}" doesn't fit`);
  }
  return problems.map((p) => `with longer text: ${p}`);
}

// Runs inside the page: forces a theme the way a host page does (data-theme on <html>,
// against the opposite system setting) and checks every visible logo matches it.
function auditForcedTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const wrong = [];
  for (const img of document.querySelectorAll('img')) {
    const src = img.currentSrc || img.src;
    if (!src.includes('/logo/') || !img.getClientRects().length) continue;
    if (src.includes('-dark.svg') !== (theme === 'dark')) wrong.push(src.split('/logo/')[1]);
  }
  return wrong.map((f) => `forced ${theme} theme shows the ${theme === 'dark' ? 'light' : 'dark'} logo ${f}`);
}

async function main() {
  mkdirSync(shotsDir, { recursive: true });
  const pages = readdirSync(pagesDir).filter((f) => f.endsWith('.html')).sort();
  const browser = await chromium.launch();
  const failures = [];
  const idsByPage = new Map();
  const linksByPage = new Map();

  // Each theme and width has its own page, so they run at the same time.
  await Promise.all(SCHEMES.flatMap((colorScheme) => WIDTHS.map(async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme });
    for (const file of [...pages, chartPage]) {
      const chart = file === chartPage;
      const url = pathToFileURL(chart ? chartPage : join(pagesDir, file)).href;
      const name = chart ? 'colour-chart.html' : file;
      const suffix = colorScheme === 'light' ? '' : `-${colorScheme}`;
      // A page may hold several states, each shown by its #anchor (wireframes.css): check them all.
      let states = [''];
      for (let i = 0; i < states.length; i++) {
        const state = states[i];
        await page.goto('about:blank'); // so a changed #anchor alone still reloads the page
        await page.goto(state ? `${url}#${state}` : url);
        await page.evaluate(() => document.fonts.ready);
        const { problems, links, ids } = await page.evaluate(auditPage, { minTarget: MIN_TARGET, product: !chart });
        const where = `${name}${state && `#${state}`} @${width}px ${colorScheme}`;
        problems.forEach((p) => failures.push(`${where}: ${p}`));
        if (chart) continue; // its links point at brand docs, not wireframes
        if (!state) {
          idsByPage.set(file, new Set(ids));
          linksByPage.set(file, links);
          states = states.concat(await page.evaluate(() => [...document.querySelectorAll('.state[id]:not(.default), .action[id]:not(.default)')].map((e) => e.id)));
        }
        await page.screenshot({ path: join(shotsDir, `${file.replace('.html', '')}${state && `-${state}`}-${width}${suffix}.png`), fullPage: true });
        const pops = await page.evaluate(auditPage, { minTarget: MIN_TARGET, popovers: true });
        pops.problems.forEach((p) => failures.push(`${where} (pop-up): ${p}`));
        if (colorScheme === 'light') {
          await page.reload(); // the pop-ups are still open
          await page.evaluate(() => document.fonts.ready);
          (await page.evaluate(auditLongText)).forEach((p) => failures.push(`${where}: ${p}`));
        }
      }
    }
    await page.close();
  })));
  // A host can force either theme against the system setting; logos must follow it.
  for (const [colorScheme, theme] of [['light', 'dark'], ['dark', 'light']]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme });
    for (const file of pages) {
      await page.goto(pathToFileURL(join(pagesDir, file)).href);
      (await page.evaluate(auditForcedTheme, theme)).forEach((p) => failures.push(`${file}: ${p}`));
    }
    await page.close();
  }
  await browser.close();

  // Internal links and #anchors must resolve to a wireframe file and element.
  for (const [file, links] of linksByPage) {
    for (const href of links) {
      if (/^[a-z]+:/i.test(href)) continue; // external
      const [path, anchor] = href.split('#');
      const target = path || file;
      if (!existsSync(join(pagesDir, target))) failures.push(`${file}: link to missing ${href}`);
      else if (anchor && !idsByPage.get(target)?.has(anchor)) failures.push(`${file}: no #${anchor} in ${target}`);
    }
  }

  if (failures.length) {
    console.error(`✗ wireframes: ${failures.length} problem(s)`);
    failures.forEach((f) => console.error(`  ${f}`));
    return 1;
  }
  console.log(`✓ wireframes: ${pages.length} pages and the colour chart at ${WIDTHS.join(', ')} px, light and dark; screenshots in scripts/wireframes/screenshots/`);
  return 0;
}

process.exitCode = await main();
