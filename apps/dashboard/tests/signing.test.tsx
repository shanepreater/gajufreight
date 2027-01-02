/** Signing, followed through to final. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { mode } from '#mode';
import type { Shipment } from '../src/api/schemas.ts';
import { FINAL, REFRESHED, answer, event, later, open, refuse, startClock } from './helpers.tsx';

beforeEach(() => {
  mode.fetch = answer;
});

it('sends a request for quotes, from the form to final', async () => {
  startClock();
  const user = userEvent.setup();
  open('/request-quotes');
  await screen.findByText(/^block /); // the height is needed to set the deadline
  await user.click(screen.getByRole('button', { name: 'Send to 3 forwarders' }));
  expect(await screen.findByRole('heading', { name: 'Send your request for quotes' })).toBeVisible();
  expect(screen.getByText('No payment now')).toBeVisible();
  expect(screen.getByText(/^ak_2PC…/)).toBeVisible(); // to compare with the wallet
  expect(screen.getByText(/^About \d+ \w+ \d{4}, \d\d:\d\d \S+$/)).toBeVisible(); // the last part is the time zone
  expect(screen.getByText('3 packages, 120 × 100 × 150 cm, 450 kg each')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Sign for me' }));
  expect(await screen.findByText('Signed and on its way')).toBeVisible();
  await later(FINAL);
  expect(await screen.findByText('Your request is sent')).toBeVisible();
  await user.click(await screen.findByRole('link', { name: 'View the shipment' }));
  expect(await screen.findByText('Not on its way yet')).toBeVisible();
  expect(screen.getByText('Next: Yantian')).toBeVisible();
  expect(await screen.findByText('Table lamps')).toBeVisible();
});

it('keeps the link to a new shipment after its next event, and stops asking once it is lost', async () => {
  startClock();
  const user = userEvent.setup();
  let asked = 0;
  let quoted = false;
  let lost = false;
  mode.fetch = async (path, init) => {
    if (path.startsWith('/api/signing-requests/')) {
      asked += 1;
      if (lost) return refuse('UNKNOWN_REQUEST', 404)();
    }
    const response = await answer(path, init);
    if (path !== '/api/shipments' || init?.method === 'POST' || !quoted) return response;
    const body = (await response.json()) as { shipments: Shipment[] };
    return Response.json({ ...body, shipments: body.shipments.map((each) => ({ ...each, latest: event('Quoted', {}) })) });
  };
  open('/request-quotes');
  await screen.findByText(/^block /);
  await user.click(screen.getByRole('button', { name: 'Send to 3 forwarders' }));
  await user.click(await screen.findByRole('button', { name: 'Sign for me' }));
  await later(FINAL);
  await screen.findByRole('link', { name: 'View the shipment' });
  quoted = true;
  await later(REFRESHED);
  expect(screen.getByRole('link', { name: 'View the shipment' })).toBeVisible();

  await user.click(screen.getByRole('link', { name: 'Request quotes' }));
  await screen.findByText(/^block /);
  await user.click(screen.getByRole('button', { name: 'Send to 3 forwarders' }));
  await screen.findByRole('button', { name: 'Sign for me' });
  lost = true;
  await later(2500); // it asks every 2 seconds
  await screen.findByText(/lost track/);
  const before = asked;
  await later(2500);
  expect(asked).toBe(before);
});
