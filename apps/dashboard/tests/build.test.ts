import { build } from 'vite';
import { expect, it } from 'vitest';

/** Every script a build would serve, as one text. */
async function scripts(mode: string) {
  const built = await build({ mode, logLevel: 'silent', build: { write: false } });
  const outputs = (Array.isArray(built) ? built : [built]) as { output: { type: string; code?: string }[] }[];
  return outputs.flatMap(({ output }) => output.map(({ code }) => code ?? '')).join('\n');
}

// Only in the practice module, its pretend chain and the demo's companies.
const PRACTICE_ONLY = ['gf-practice-1', 'gf-stretched', 'Aroha Home Goods'];

it('leaves practice mode out of the normal build', async () => {
  const [normal, practice] = [await scripts('production'), await scripts('practice')];
  expect(PRACTICE_ONLY.filter((text) => practice.includes(text))).toEqual(PRACTICE_ONLY);
  expect(PRACTICE_ONLY.filter((text) => normal.includes(text))).toEqual([]);
}, 60_000);
