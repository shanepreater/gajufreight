import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mode } from '#mode';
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
const isPreview = (href: string) => PAGES.includes(href) || Object.keys(SCREENS).some((path) => href === `${COMING_SOON}/${path}`);

it('lists every screen, and each link opens it', async () => {
  open(COMING_SOON);
  expect(await screen.findByRole('heading', { level: 1, name: 'Coming soon' })).toBeVisible();
  const links = screen.getAllByRole('link', { name: /^Take a look / }).map((link) => link.getAttribute('href'));
  expect(links).toEqual(Object.keys(SCREENS).map((path) => `${COMING_SOON}/${path}`));
});

it('is one step away on every page', async () => {
  open();
  await screen.findByRole('table');
  expect(screen.getByRole('link', { name: 'Coming soon' })).toHaveAttribute('href', COMING_SOON);
});

describe.each(PAGES)('%s', (page) => {
  it('says it is an example, and has nothing that can be pressed or sent', async () => {
    open(page);
    const preview = await screen.findByRole('group', { name: 'Coming soon' });
    expect(screen.getByText(/made-up people and companies/)).toBeVisible();
    const inside = within(preview);
    const controls = ['button', 'textbox', 'checkbox', 'radio', 'combobox'].flatMap((role) => inside.queryAllByRole(role));
    for (const control of [...controls, ...preview.querySelectorAll('input')]) expect(control).toBeDisabled();
    // A link only goes to another example, never to a real page, a wallet or another site.
    for (const link of inside.queryAllByRole('link')) expect(link.getAttribute('href')).toSatisfy(isPreview);
    // Asked for only by the page around it: the companies and the footer's block.
    for (const [path, init] of asked.mock.calls) {
      expect(['/api/companies', '/api/shipments']).toContain(path);
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });
});

it.each([`${COMING_SOON}/nothing`, `${COMING_SOON}/join/nothing`, `${COMING_SOON}/constructor`, `${COMING_SOON}/join/constructor`])('has no page at %s', async (page) => {
  open(page);
  expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});
