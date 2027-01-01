import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mode } from '#mode';
import companies from '../../../demo/companies.json';
import { EXAMPLE } from '../src/coming-soon/example.ts';
import { SCREENS } from '../src/coming-soon/frame.tsx';
import { COMING_SOON } from '../src/coming-soon/parts.tsx';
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

it('uses a company that is not in the demo, so nobody takes it for a real one', () => {
  expect(companies.map(({ name }) => name)).not.toContain(EXAMPLE.company);
});

describe.each(PAGES)('%s', (path) => {
  it('says it is an example, and has nothing that can be pressed or sent', async () => {
    open(path);
    expect(await screen.findByText(/made-up people and companies/)).toBeVisible();
    expect(document.title).toContain('Coming soon');
    expect(page().querySelector('[aria-current="page"]')).toHaveAttribute('href', path);
    expect(page().textContent, 'a name or amount is missing').not.toMatch(/[{}]/);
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

it('says who each button is about', async () => {
  open(`${COMING_SOON}/company/owner`);
  expect(await screen.findByRole('link', { name: 'Remove Jaap Bakker' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Change role: Ruud Janssen' })).toBeVisible();
});

it.each(['nothing/company', 'join', 'join/nothing', 'constructor/company', 'join/constructor'])('has no page at %s', async (path) => {
  open(`${COMING_SOON}/${path}`);
  expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});
