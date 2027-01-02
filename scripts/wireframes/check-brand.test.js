import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkBrand } from './check-brand.js';
import { contrast } from './lib/contrast.js';

const read = (f) => readFileSync(new URL(`../../docs/brand/${f}`, import.meta.url), 'utf8');
const real = () => ({ css: read('brand.css'), guide: read('brand-guide.md'), chart: read('colour-chart.html'), pages: [], logos: [] });
const has = (problems, text) => assert.ok(problems.some((p) => p.includes(text)), `expected "${text}" in:\n${problems.join('\n')}`);

test('the committed brand files agree', () => {
  assert.deepEqual(checkBrand(real()), []);
});

test('contrast matches WCAG reference values', () => {
  assert.equal(contrast('#000000', '#FFFFFF').toFixed(2), '21.00');
  assert.equal(contrast('#FFFFFF', '#FFFFFF').toFixed(2), '1.00');
  assert.equal(contrast('#FF5722', '#FFFFFF').toFixed(2), '3.16');
});

test('a brand.css colour the guide does not list is caught', () => {
  const b = real();
  b.css = b.css.replace('--gf-muted: #4B5563;', '--gf-muted: #4B5564;');
  has(checkBrand(b), 'muted light is #4B5563');
});

test('a pair that drops below its minimum is caught', () => {
  const b = real();
  b.css = b.css.replace('--gf-accent-text: #C2410C;', '--gf-accent-text: #FF5722;');
  has(checkBrand(b), 'accent-text on surface (light) is 3.16:1, below 4.5:1');
});

test('the two dark blocks must not drift apart', () => {
  const b = real();
  b.css = b.css.replace("[data-theme='dark'] {\n  --gf-surface: #111827;", "[data-theme='dark'] {\n  --gf-surface: #000000;");
  has(checkBrand(b), '--gf-surface is #000000 for [data-theme=dark] but #111827 for system dark');
});

test('a chart missing an approved pair is caught', () => {
  const b = real();
  b.chart = b.chart.replaceAll('data-pair="ink/danger-surface"', 'data-pair="ink/surface-alt"');
  has(checkBrand(b), 'approved pairs differ');
});

test('a stated ratio that is wrong is caught', () => {
  const b = real();
  b.guide = b.guide.replace('| Body text | 4.5:1 | 17.74:1 |', '| Body text | 4.5:1 | 18.00:1 |');
  has(checkBrand(b), 'ink on surface (light) says 18.00:1');
});

test('inline styles and raster logos are rejected', () => {
  const b = { ...real(), pages: [['x.html', '<p style="color:red">']], logos: [['logo/x.svg', '<svg><image href="data:image/png;base64,AA"/></svg>']] };
  const problems = checkBrand(b);
  has(problems, 'x.html: inline style=');
  has(problems, 'logo/x.svg: embedded raster image');
});

test('a pair or swatch missing from one theme panel is caught, even if the other repeats it', () => {
  const b = real();
  const [light, dark] = b.chart.split('<section data-theme="dark"');
  b.chart = light.replace(/<tr data-pair="ink\/danger-surface"[^\n]*\n/, '').replace('data-token="muted"', 'data-token="ink"') + '<section data-theme="dark"' + dark;
  const problems = checkBrand(b);
  has(problems, 'light panel: approved pairs differ');
  has(problems, 'light panel: swatches differ');
});

test('arbitrary colour utilities in built CSS are rejected', () => {
  const b = { ...real(), built: [['x.built.css', '.bg-\\[\\#…\\] { background-color: #…; }']] };
  has(checkBrand(b), 'x.built.css: arbitrary colour utility');
});

test('inline styles are caught however they are written', () => {
  const b = { ...real(), pages: [['x.html', '<p STYLE = "color:red">']] };
  has(checkBrand(b), 'x.html: inline style=');
});

test('a colour of the app\'s own is caught, and a token or an import is not', () => {
  const found = (source) => checkBrand({ ...real(), app: [['a.tsx', source]] });
  for (const source of ['className="bg-[#FF0000]"', "{ color: '#f00' }", 'fill="rgb(1 2 3)"', 'a { color: oklch(50% 0 0); }',
    '<input accept="image/*" color="#FF0000" /> /* a comment */']) {
    has(found(source), 'a.tsx: its own colour');
  }
  assert.deepEqual(found("import { mode } from '#mode'; <a href=\"#packages\" className=\"bg-surface\" />; // #217"), []);
});
