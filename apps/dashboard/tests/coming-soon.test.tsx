import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mode } from '#mode';
import companies from '../../../demo/companies.json';
import { ARBITERS } from '../src/coming-soon/dispute.tsx';
import { EXAMPLE, HELD, gajus } from '../src/coming-soon/example.ts';
import { SCREENS } from '../src/coming-soon/frame.tsx';
import { COMING_SOON } from '../src/coming-soon/parts.tsx';
import { settle } from '../src/coming-soon/settlement.ts';
import { COLLECT, COLLECTED, CONFIRM_BY } from '../src/coming-soon/trip.ts';
import { answer, open } from './helpers.tsx';

const asked = vi.fn(answer);
beforeEach(() => {
  asked.mockClear();
  mode.fetch = asked;
});

const PAGES = Object.entries(SCREENS).flatMap(([path, { parts }]) =>
  Object.keys(parts).map((part) => `${COMING_SOON}/${path}/${part}`));
const page = () => document.querySelector('main') as HTMLElement;

it('lists every screen, with a link to its first part', async () => {
  open(COMING_SOON);
  expect(await screen.findByRole('heading', { level: 1, name: 'Coming soon' })).toBeVisible();
  const links = screen.getAllByRole('link', { name: /^Take a look / }).map((link) => link.getAttribute('href'));
  expect(links).toEqual(Object.entries(SCREENS).map(([path, { parts }]) => `${COMING_SOON}/${path}/${Object.keys(parts)[0]}`));
});

it('is linked from the footer', async () => {
  open();
  await screen.findByRole('table');
  expect(screen.getByRole('link', { name: 'Coming soon' })).toHaveAttribute('href', COMING_SOON);
});

it('uses companies that are not in the demo, so nobody takes one for a real one', () => {
  const { company, shipper, forwarder, receiver, port } = EXAMPLE;
  const real = companies.map(({ name }) => name);
  expect([company, shipper, forwarder, receiver, port, ...ARBITERS].filter((name) => real.includes(name))).toEqual([]);
});

describe.each(PAGES)('%s', (path) => {
  it('says it is an example, and has nothing that can be pressed or sent', async () => {
    open(path);
    expect(await screen.findByText(/made-up people and companies/)).toBeVisible();
    expect(document.title).toContain('Coming soon');
    expect(page().querySelector('[aria-current="page"]')).toHaveAttribute('href', path);
    expect(page().textContent, 'a name or amount is missing').not.toMatch(/[{}]/);
    for (const { name } of companies) expect(page(), 'a demo company is in an example').not.toHaveTextContent(name);
    for (const control of page().querySelectorAll('button, input, select, textarea')) expect(control).toBeDisabled();
    // A link only goes to another example, never to a real page, a wallet or another site.
    for (const link of page().querySelectorAll('a')) expect([COMING_SOON, ...PAGES]).toContain(link.getAttribute('href'));
    // Asked for only by the page around it: the companies and the footer's block.
    for (const [address, init] of asked.mock.calls) {
      expect(['/api/companies', '/api/shipments']).toContain(address);
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });
});

// The time is only an estimate: the block is what the contract goes by.
it.each([
  ['counter/ask', ['1,218,780', '1,205,040']],
  ['counter/final', ['1,218,780', '1,205,400']],
  ['counter/changed', ['1,218,780']],
  ['dispute/reported', ['1,206,447']],
  ['dispute/deciding', ['1,206,882']],
  ['refund/ready', ['1,219,740']],
  ['legs/waiting', ['1,206,780']],
  ['job/confirm', ['1,206,780']],
  ['admin/review', ['1,208,363']],
])('shows the block beside each deadline on %s', async (path, blocks) => {
  open(`${COMING_SOON}/${path}`);
  await screen.findByText(/made-up people and companies/);
  for (const block of blocks) expect(page()).toHaveTextContent(`block ${block}`);
});

it('says who each button is about', async () => {
  open(`${COMING_SOON}/company/owner`);
  expect(await screen.findByRole('link', { name: 'Remove Jaap Bakker' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Change role: Ruud Janssen' })).toBeVisible();
});

describe('the split of a dispute', () => {
  const deposit = gajus(18);

  it.each([
    // The forwarder's share, how many voted, then what each side gets, in hundredths of a Gaju.
    [67, 3, 608_94n, 291_06n], // the shipper got under half, so its deposit goes to the forwarder
    [50, 2, 441_00n, 459_00n], // exactly half brings the deposit back
    [51, 2, 467_82n, 432_18n],
    [0, 3, 0n, 900_00n],
    [100, 3, 900_00n, 0n],
    [50, 0, 450_00n, 468_00n], // nobody voted, so there's no fee
  ])('gives the forwarder %i%% with %i votes', (pct, votes, forwarder, shipper) => {
    const paid = settle(HELD, deposit, pct, votes);
    expect([paid.forwarder, paid.shipper]).toEqual([forwarder * 10n ** 16n, shipper * 10n ** 16n]);
  });

  it('always pays out exactly what went in, whatever the rounding', () => {
    for (const held of [1n, 7n, 1_001n, HELD + 1n]) {
      for (const votes of [0, 1, 2, 3, 7]) {
        for (let pct = 0; pct <= 100; pct += 1) {
          const { forwarder, shipper, fee } = settle(held, 1n + held / 50n, pct, votes);
          expect(forwarder + shipper + fee).toBe(held + 1n + held / 50n);
        }
      }
    }
  });
});

it.each([
  ['settled', ['608.94 木', '291.06 木', '18 木', '918 木']],
  ['no-decision', ['441 木', '459 木', '18 木', '918 木']],
])('shows what each side gets when it is %s', async (part, amounts) => {
  open(`${COMING_SOON}/dispute/${part}`);
  const table = await screen.findByRole('table');
  expect([...table.querySelectorAll('tbody td:last-child')].map((cell) => cell.textContent)).toEqual(amounts);
});

it('shows an arbiter only that others have voted, not how, until they vote', async () => {
  open(`${COMING_SOON}/dispute/vote`);
  const panel = await screen.findByRole('region', { name: 'The arbiters' });
  expect(panel).toHaveTextContent('Oresund ArbitrationVoted');
  expect(panel).not.toHaveTextContent('%');
});

it('shows a forwarder where its money stands after each payment', async () => {
  open(`${COMING_SOON}/legs/board`);
  const table = await screen.findByRole('table');
  expect([...table.querySelectorAll('tbody td:last-child')].map((cell) => cell.textContent))
    .toEqual(['-30 木', '-1,530 木', '-930 木', '-1,330 木', '170 木', '1,070 木']);
  expect(screen.getAllByText('To come')).toHaveLength(3);
  expect(screen.getByText('You keep (35.7%)')).toBeVisible();
  expect(screen.getByText(/at most 1,530 木 of your own money is out at once, and you finish 1,070 木 ahead/)).toBeVisible();
});

it('has a carrier confirm before it collects, since the forwarder can cancel until then', async () => {
  expect(CONFIRM_BY).toBeLessThan(COLLECT);
  expect(COLLECT).toBeLessThanOrEqual(COLLECTED);
  open(`${COMING_SOON}/job/confirm`);
  expect(await screen.findByText(/Don't set off until you've confirmed/)).toBeVisible();
});

it('tells two quotes for a leg apart by name', async () => {
  open(`${COMING_SOON}/legs/quotes`);
  expect(await screen.findByRole('button', { name: 'Ask for another price: Peelland Transport' })).toBeVisible();
});

it('gives the admin who approves a change the reason for it', async () => {
  open(`${COMING_SOON}/admin/review`);
  expect(await screen.findByText('Most deals settle after one or two.')).toBeVisible();
});

it('tells both charges apart by name, since their buttons look the same', async () => {
  open(`${COMING_SOON}/charges/answer`);
  expect(await screen.findByRole('button', { name: 'Pay 120 木: Port storage (demurrage)' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Decline: Delivering again' })).toBeVisible();
});

it('puts no price and no picture of a code on a label', async () => {
  open(`${COMING_SOON}/labels/all`);
  const label = await screen.findByRole('group', { name: 'Label for GF-7K2M-P1' });
  expect(label).not.toHaveTextContent('木');
  expect(label.querySelector('img, svg, canvas')).toBeNull();
});

it.each(['nothing/company', 'join', 'join/nothing', 'constructor/company', 'join/constructor'])('has no page at %s', async (path) => {
  open(`${COMING_SOON}/${path}`);
  expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});
