import { expect, it } from 'vitest';
import { decimalFrom } from '../src/ui/format.ts';
import { problemsIn as problems, sizesOf } from '../src/screens/request-quotes.tsx';

const problemsIn = (given: typeof form, now: number, mark = '.') =>
  problems(given, sizesOf(given, (typed) => decimalFrom(typed, mark)), now);
const NOW = new Date(2026, 11, 30, 12).getTime();
const line = { count: '3', length: '120', width: '100', height: '150', weight: '450' };
const form = {
  lines: [line], contents: ['Lamps', 'Pans', 'Towels', 'left over from a larger load'], origin: 'CNYTN', destination: 'NLTLB',
  incoterm: 'FCA', deliverBy: '2027-02-06', name: 'Lindqvist', address: 'Tilburg', invited: ['ak_a'],
};

it('has nothing to say about a good request', () => {
  expect(problemsIn(form, NOW)).toEqual({});
});

// Each limit, and the first value past it, as the API would be sent it (whole mm and g).
it.each([
  ['weight', '0.001', true], ['weight', '0.0004', false], ['weight', '0', false], ['weight', '-1', false],
  ['weight', '100000', true], ['weight', '100000.1', false], ['weight', 'heavy', false], ['weight', '', false],
  ['length', '0.1', true], ['length', '0.04', false], ['length', '100001', false],
  ['count', '1', true], ['count', '0', false], ['count', '1.5', false], ['count', '', false],
] as const)('%s of "%s" is fine: %s', (size, value, fine) => {
  const found = problemsIn({ ...form, lines: [{ ...line, [size]: value }] }, NOW);
  expect(found[`${size}-0`] === undefined).toBe(fine);
});

it.each([['20', undefined], ['21', 'request.problem.tooMany']])('%s packages', (count, problem) => {
  expect(problemsIn({ ...form, lines: [{ ...line, count }] }, NOW)['count-0']).toBe(problem);
});

it.each([['2026-12-30', false], ['2026-12-31', true], ['', false]])('deliver by %s is fine: %s', (deliverBy, fine) => {
  expect(problemsIn({ ...form, deliverBy }, NOW).deliverBy === undefined).toBe(fine);
});

it.each([
  ['450.5', '.', 450.5], ['450,5', ',', 450.5], ['450.5', ',', 450.5], ['４５０．５', '.', 450.5], [' 7 ', '.', 7], ['.5', '.', 0.5],
  ['1,000', '.', NaN], ['1.000,5', ',', NaN], ['1e3', '.', NaN], ['0x10', '.', NaN], ['', '.', NaN],
])('reads "%s", with "%s" as the decimal mark, as %s', (typed, mark, value) => {
  expect(decimalFrom(typed, mark)).toBe(value);
});
