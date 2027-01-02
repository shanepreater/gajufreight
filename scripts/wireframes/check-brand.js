#!/usr/bin/env node
// Keeps the brand in step (docs/brand/brand-guide.md):
// - brand.css: both dark blocks match, and every theme defines the same tokens;
// - the guide's token table matches brand.css, and its contrast table matches the
//   recomputed ratios, each meeting its minimum;
// - each theme panel of the colour chart lists the same tokens and pairs as the guide;
// - built CSS has no arbitrary colour utilities (bg-[#…]): only tokens exist;
// - brand and wireframe pages have no inline styles, and logos have no raster images;
// - the app's source names no colour of its own: only tokens.
// Needs no packages, so CI runs it.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENTRIES } from './build-css.js';
import { contrast } from './lib/contrast.js';

const here = dirname(fileURLToPath(import.meta.url));
const brandDir = resolve(here, '../../docs/brand');
const read = (f) => readFileSync(join(brandDir, f), 'utf8');
const root = resolve(here, '../..');
const wireframesDir = join(root, 'docs/wireframes');
const appDir = join(root, 'apps/dashboard/src');

export function tokensIn(css, selector) {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`brand.css: no block "${selector}"`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--gf-([a-z-]+):\s*(#[0-9A-Fa-f]{6})/g)].map(([, k, v]) => [k, v.toUpperCase()]));
}

const rows = (md, header) => {
  const at = md.indexOf(header);
  if (at < 0) return [];
  const lines = md.slice(at).split('\n').slice(2);
  const end = lines.findIndex((l) => !l.startsWith('|'));
  return lines.slice(0, end < 0 ? undefined : end).map((l) => l.split('|').slice(1, -1).map((c) => c.trim().replaceAll('`', '')));
};
// The chart's light and dark panels are each checked on their own.
const panel = (html, theme) => {
  const start = html.indexOf(`<section data-theme="${theme}"`);
  return start < 0 ? '' : html.slice(start, html.indexOf('</section>', start));
};
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

export function checkBrand({ css, guide, chart, pages = [], logos = [], built = [], app = [] }) {
  const problems = [];
  const light = tokensIn(css, ":root, [data-theme='light'] {");
  const dark = tokensIn(css, "\n[data-theme='dark'] {");
  const media = tokensIn(css, ":root:not([data-theme='light']) {");
  const names = new Set(Object.keys(light));
  for (const [label, theme] of [['dark', dark], ['system dark', media]]) {
    if (!same(names, new Set(Object.keys(theme)))) problems.push(`brand.css: ${label} tokens differ from light`);
  }
  for (const k of names) if (dark[k] !== media[k]) problems.push(`brand.css: --gf-${k} is ${dark[k]} for [data-theme=dark] but ${media[k]} for system dark`);

  const tokenRows = rows(guide, '| Token | Light | Dark | Use |');
  if (!same(names, new Set(tokenRows.map((r) => r[0])))) problems.push('guide: token table lists different tokens from brand.css');
  for (const [k, l, d] of tokenRows) {
    if (light[k] !== l?.toUpperCase()) problems.push(`guide: ${k} light is ${l}, brand.css has ${light[k]}`);
    if (dark[k] !== d?.toUpperCase()) problems.push(`guide: ${k} dark is ${d}, brand.css has ${dark[k]}`);
  }

  const pairRows = rows(guide, '| Text or mark | On | Use | Needs | Light | Dark |');
  if (!pairRows.length) problems.push('guide: no contrast table');
  for (const [fg, bg, , needs, l, d] of pairRows) {
    const min = parseFloat(needs);
    for (const [label, theme, stated] of [['light', light, l], ['dark', dark, d]]) {
      if (!theme[fg] || !theme[bg]) { problems.push(`guide: pair ${fg}/${bg} uses an unknown token`); continue; }
      const actual = contrast(theme[fg], theme[bg]);
      if (actual.toFixed(2) !== parseFloat(stated).toFixed(2)) problems.push(`guide: ${fg} on ${bg} (${label}) says ${stated}, actual ${actual.toFixed(2)}:1`);
      if (actual < min) problems.push(`${fg} on ${bg} (${label}) is ${actual.toFixed(2)}:1, below ${min}:1`);
    }
  }

  const guidePairs = new Set(pairRows.map(([fg, bg, , n]) => `${fg}/${bg}@${parseFloat(n)}`));
  for (const theme of ['light', 'dark']) {
    const html = panel(chart, theme);
    const chartPairs = new Set([...html.matchAll(/data-pair="([a-z-]+\/[a-z-]+)" data-min="([\d.]+)"/g)].map(([, p, m]) => `${p}@${parseFloat(m)}`));
    if (!same(chartPairs, guidePairs)) problems.push(`colour chart ${theme} panel: approved pairs differ from the guide`);
    const chartTokens = new Set([...html.matchAll(/data-token="([a-z-]+)"/g)].map(([, t]) => t));
    if (!same(chartTokens, names)) problems.push(`colour chart ${theme} panel: swatches differ from brand.css tokens`);
  }

  for (const [file, html] of pages) if (/<[^>]*\sstyle\s*=/i.test(html)) problems.push(`${file}: inline style= (use a utility or component class)`);
  for (const [file, out] of built) if (/\\\[\\?#/.test(out)) problems.push(`${file}: arbitrary colour utility (use a brand token)`);
  for (const [file, source] of app) {
    const code = source.replace(/(?<=^|[\s{])(?:\/\*[\s\S]*?\*\/|\/\/.*)/gm, ''); // an issue number in a comment looks like a colour
    const own = code.match(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i);
    if (own) problems.push(`${file}: its own colour "${own[0]}" (use a brand token)`);
  }
  for (const [file, svg] of logos) if (/<image\b|data:image\/(png|jpe?g|gif|webp)/i.test(svg)) problems.push(`${file}: embedded raster image`);
  return problems;
}

function main() {
  const problems = checkBrand({
    css: read('brand.css'),
    guide: read('brand-guide.md'),
    chart: read('colour-chart.html'),
    pages: [brandDir, wireframesDir].flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.html'))
      .map((f) => [relative(root, join(dir, f)), readFileSync(join(dir, f), 'utf8')])),
    logos: readdirSync(join(brandDir, 'logo')).filter((f) => f.endsWith('.svg')).map((f) => [`logo/${f}`, read(`logo/${f}`)]),
    app: ['../index.html', ...readdirSync(appDir, { recursive: true }).filter((f) => /\.(tsx?|css)$/.test(f))]
      .map((f) => [relative(root, join(appDir, f)), readFileSync(join(appDir, f), 'utf8')]),
    built: ENTRIES.map(([, out]) => [out, readFileSync(join(root, out), 'utf8')]),
  });
  if (problems.length) {
    console.error(`✗ brand: ${problems.length} problem(s)`);
    problems.forEach((p) => console.error(`  ${p}`));
    return 1;
  }
  console.log('✓ brand: tokens, guide and chart agree; the app uses only tokens; all approved pairs meet WCAG AA');
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
