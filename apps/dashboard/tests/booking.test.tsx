import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mode } from '#mode';
import type { Shipment } from '../src/api/schemas.ts';
import { load } from '../src/practice/world.ts';
import { FINAL, RETRIED, answer, changed, idOf, instead, later, open, refuse, startClock, walletOf } from './helpers.tsx';

const actAs = (name: string) => sessionStorage.setItem('gf-company', idOf(name));
/** The samples: 0 paid out, 1 on its way, 2 with two quotes in, 3 new. */
const sample = (index: number) => load().shipments[index]?.id ?? '';
const PUCK = '0'.repeat(18);

beforeEach(() => {
  mode.fetch = answer;
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('works out the fee and the stages as the forwarder types a price', async () => {
  const user = userEvent.setup();
  actAs('Tasman');
  open(`/shipments/${sample(3)}/quote`);
  expect(await screen.findByText(/^If you win, you're paid the full 3,000 木, and you pay 30 木/)).toBeVisible();
  expect(screen.getByText(/fee is 30 木: 1% of the price/)).toBeVisible();
  expect(screen.getByRole('table')).toHaveTextContent(/600 木.*900 木.*1,500 木/);
  const price = screen.getByLabelText('Price, 木');
  const type = async (text: string) => { await user.clear(price); await user.type(price, text); };
  await type('3');
  expect(screen.getByText(/fee is 0.3 木: 10% of the price, the most it can ever be/)).toBeVisible();
  await type('50');
  expect(screen.getByText(/fee is 1 木: the lowest we charge, as 1% of the price would be less/)).toBeVisible();
  await type('12,34');
  expect(screen.getByText('Enter a price to see GajuFreight\'s fee.')).toBeVisible();
  expect(screen.getByRole('table')).not.toHaveTextContent('木');
});

it('says what to fix before a quote is sent', async () => {
  const user = userEvent.setup();
  actAs('Tasman');
  open(`/shipments/${sample(3)}/quote`);
  const price = await screen.findByLabelText('Price, 木');
  await user.clear(price);
  await user.clear(screen.getByLabelText('Share of payment 2, %'));
  await user.type(screen.getByLabelText('Share of payment 2, %'), '81');
  await user.click(screen.getByRole('button', { name: 'Send quote' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('2 things to fix');
  expect(price).toHaveAccessibleDescription(/Enter a price above 0/);
  expect(screen.getByLabelText('Share of payment 2, %')).toHaveAccessibleDescription('These add up to more than 100%');
});

it('sends exactly the terms shown, and says what the forwarder will pay', async () => {
  startClock();
  const user = userEvent.setup();
  actAs('Tasman');
  const id = sample(3);
  open(`/shipments/${id}/quote`);
  await user.click(await screen.findByRole('button', { name: 'Send quote: 3,000 木' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Send your quote to Aroha Home Goods' })).toBeVisible();
  expect(screen.getByText(/fee is 30 木: 1% of the price/)).toHaveTextContent('You pay it when you confirm the job');
  const { action } = load().requests[0] ?? {};
  expect(action).toMatchObject({
    kind: 'quote', shipment: id,
    body: {
      signer: walletOf('Tasman'), price: `3000${PUCK}`,
      schedule: [{ location: 'CNYTN', pct: 20 }, { location: 'NLRTM', pct: 30 }],
      attestors: [walletOf('Yantian'), walletOf('Maasvlakte'), walletOf('Brabant')],
    },
  });
  await user.click(screen.getByRole('button', { name: 'Sign for me' }));
  await later(FINAL);
  expect(await screen.findByText('Your quote is sent')).toBeVisible();
  expect(screen.getByText(/^Next it's Aroha Home Goods/)).toBeVisible();
  await user.click(screen.getByRole('link', { name: 'View the shipment' }));
  expect(await screen.findByText(/Aroha Home Goods can accept this/)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Prepare a quote' })).toBeNull();
}, 20_000);

it('never offers a day later than the shipper asked for as that same day', async () => {
  const user = userEvent.setup();
  actAs('Tasman');
  const id = sample(3);
  const latest = load().shipments[3]?.request.consignment.deliver_by ?? 0;
  open(`/shipments/${id}/quote`);
  const by = await screen.findByLabelText('Deliver by');
  const day = new Date(Date.now() + (latest - Math.floor(Date.now() / 180_000)) * 180_000).toLocaleDateString('sv');
  await user.clear(by);
  await user.type(by, day);
  await user.click(screen.getByRole('button', { name: /^Send quote: / }));
  await screen.findByRole('button', { name: 'Sign for me' });
  expect(load().requests[0]?.action).toMatchObject({ body: { deadline: latest } });
});

it('lets the shipper compare quotes and accept one', async () => {
  const user = userEvent.setup();
  const id = sample(2);
  open(`/shipments/${id}`);
  const tasman = await screen.findByRole('article', { name: 'Quote from Tasman Freight Forwarding' });
  expect(within(tasman).getByText('420 木')).toBeVisible();
  expect(within(tasman).getByText('2 days before it\'s needed')).toBeVisible();
  expect(screen.getByRole('article', { name: 'Quote from Nordhaven Logistics' })).toHaveTextContent('2,250 木');
  await user.click(await within(tasman).findByRole('button', { name: 'Accept 2,100 木' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Accept the quote from Tasman Freight Forwarding' })).toBeVisible();
  expect(screen.getByText('It can\'t be undone.', { exact: false })).toBeVisible();
  expect(load().requests[0]?.action).toMatchObject({ kind: 'accept', body: { forwarder: walletOf('Tasman') } });
});

it('offers nothing to accept once a quote has expired or been countered', async () => {
  changed('/api/shipments/', (shipment) => ({
    ...shipment,
    offers: shipment.offers.map((offer, index) => ({
      ...offer, ...(index === 0 ? { valid_until: 1 } : { countered_price: `1900${PUCK}` }),
    })),
  }) as unknown as Shipment);
  open(`/shipments/${sample(2)}`);
  expect(await screen.findByText('Expired')).toBeVisible();
  expect(screen.getByText('Counter-offer: 1,900 木')).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Accept/ })).toBeNull();
});

it('points out an account we don\'t know among those who release money', async () => {
  changed('/api/shipments/', (shipment) => ({
    ...shipment,
    offers: shipment.offers.map((offer, index) => (index === 0 && offer.terms
      ? { ...offer, terms: { ...offer.terms, attestors: [walletOf('Yantian'), 'ak_stranger1234567'], replace: [walletOf('Marine'), walletOf('Kiwa')] } } : offer)),
  }));
  open(`/shipments/${sample(2)}`);
  const [first, second] = await screen.findAllByRole('article');
  expect(first).toHaveTextContent('Includes an account we don\'t know');
  expect(first).toHaveTextContent('Swaps Marine Surveyors Guild for Kiwa Global Logistics');
  expect(second).not.toHaveTextContent('don\'t know');
});

it('points out a place we don\'t know, which may be any text', async () => {
  changed('/api/shipments/', (shipment) => ({
    ...shipment,
    offers: shipment.offers.map((offer) => (offer.terms
      ? { ...offer, terms: { ...offer.terms, schedule: [{ location: 'CUSTOMS:NLRTM', pct: 90, paid: false }] } } : offer)),
  }));
  open(`/shipments/${sample(2)}`);
  const [first] = await screen.findAllByRole('article');
  expect(first).toHaveTextContent('1,890 木 at “CUSTOMS:NLRTM”, a place we don\'t know');
  expect(first).not.toHaveTextContent('scan-in');
});

it('explains when the terms changed before they were accepted', async () => {
  const user = userEvent.setup();
  instead({ '/accept': refuse('TERMS_CHANGED', 409) });
  open(`/shipments/${sample(2)}`);
  await user.click(await screen.findByRole('button', { name: 'Accept 2,100 木' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The terms changed before you accepted');
  expect(screen.getByRole('button', { name: 'Accept 2,100 木' })).toBeEnabled();
});

const agreed = (shipment: Shipment): Shipment => ({
  ...shipment, status: 'Agreed', forwarder: walletOf('Tasman'), agreed: shipment.offers[0]?.terms ?? null,
});

it('shows every agreed term before the price is locked', async () => {
  changed('/api/shipments', agreed);
  open(`/shipments/${sample(2)}/book`);
  expect(await screen.findByRole('heading', { level: 1, name: 'Book with Tasman Freight Forwarding' })).toBeVisible();
  const terms = screen.getByRole('region', { name: 'What you agreed' });
  expect(terms).toHaveTextContent(/2,100 木.*420 木.*630 木.*1,050 木/);
  expect(terms).toHaveTextContent('Yantian Terminal Services, Maasvlakte Port Services and Brabant Road Haulage');
  expect(terms).toHaveTextContent('2 of 3 arbiters have about 3 days (1,440 blocks) to agree');
  expect(terms).toHaveTextContent('A delivery confirmed without the code can be challenged for about 1 day (480 blocks)');
  expect(within(terms).queryByRole('textbox')).toBeNull(); // nothing to edit
  expect(await screen.findByText('Bookshelves', { exact: false })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Book and lock 2,100 木' })).toBeEnabled();
});

const booked = (height: number, final = true) => (shipment: Shipment): Shipment => ({
  ...agreed(shipment), status: 'Unconfirmed', final,
  timeline: [{ event: 'Booked', details: {}, caller: '', tx_hash: 'th_b', height, time: 0, final: true }],
});

it('tells the forwarder what confirming costs, and until when', async () => {
  actAs('Tasman');
  const now = Math.floor(Date.now() / 180_000);
  changed('/api/shipments', booked(now));
  open(`/shipments/${sample(2)}/confirm`);
  expect(await screen.findByRole('button', { name: 'Confirm and pay 21 木' })).toBeEnabled();
  expect(screen.getByText(/The 21 木 fee isn't returned/)).toBeVisible();
  expect(screen.getByText(`block ${(now + 480).toLocaleString('en-GB')}`)).toBeVisible();
});

it('shows the locked price as pending until that is final', async () => {
  actAs('Tasman');
  changed('/api/shipments', booked(Math.floor(Date.now() / 180_000), false));
  open(`/shipments/${sample(2)}/confirm`);
  expect(await screen.findByText('2,100 木 being locked, not final yet')).toHaveClass('pending');
});

it('can be confirmed up to the last block, and not after it', async () => {
  actAs('Tasman');
  vi.spyOn(Date, 'now').mockReturnValue(Date.now()); // so no block passes meanwhile
  const last = Math.floor(Date.now() / 180_000) - 480;
  changed('/api/shipments', booked(last));
  const { unmount } = open(`/shipments/${sample(2)}/confirm`);
  expect(await screen.findByRole('button', { name: 'Confirm and pay 21 木' })).toBeEnabled();
  unmount();
  changed('/api/shipments', booked(last - 1));
  open(`/shipments/${sample(2)}/confirm`);
  expect(await screen.findByText('The time to confirm has passed')).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull();
});

it.each(['quote', 'book', 'confirm'])('does not open the %s step for a company whose turn it isn\'t', async (step) => {
  open(`/shipments/${sample(3)}/${step}`); // new, so it's the forwarders' turn, and this is the shipper
  expect(await screen.findByText('Aroha Home Goods has nothing to do here now.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /^(Send|Book|Confirm)/ })).toBeNull();
});

it('keeps the title and the way back when the fee can\'t be looked up', async () => {
  startClock();
  actAs('Tasman');
  changed('/api/shipments', booked(Math.floor(Date.now() / 180_000)));
  const others = mode.fetch;
  mode.fetch = async (path, init) => (path.endsWith('/fees') ? refuse('CHAIN_UNAVAILABLE', 503)() : others(path, init));
  open(`/shipments/${sample(2)}/confirm`);
  expect(await screen.findByRole('heading', { level: 1, name: 'Confirm the booking' })).toBeVisible();
  await later(RETRIED);
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
});

it('says so when only the list can\'t be loaded', async () => {
  startClock();
  actAs('Tasman');
  const id = sample(3);
  mode.fetch = async (path, init) => (path === '/api/shipments' ? refuse('CHAIN_UNAVAILABLE', 503)() : answer(path, init));
  open(`/shipments/${id}/quote`);
  await later(RETRIED);
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
});

it('starts with dates it would accept, even when the goods are needed soon', async () => {
  const user = userEvent.setup();
  actAs('Tasman');
  changed('/api/shipments', (shipment) => ({
    ...shipment, consignment: { ...shipment.consignment, deliver_by: Math.floor(Date.now() / 180_000) + 3 * 480 },
  }));
  open(`/shipments/${sample(3)}/quote`);
  await user.click(await screen.findByRole('button', { name: 'Send quote: 3,000 木' }));
  expect(await screen.findByRole('heading', { level: 1, name: /^Send your quote/ })).toBeVisible();
});

it('still shows a fee it couldn\'t look up as unknown, not as nothing', async () => {
  startClock();
  actAs('Tasman');
  instead({ '/fees': refuse('CHAIN_UNAVAILABLE', 503) });
  open(`/shipments/${sample(3)}/quote`);
  await later(RETRIED);
  expect(await screen.findByText(/We couldn't look up GajuFreight's fee/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Send quote: 3,000 木' })).toBeEnabled();
});

/** The wallet shows only raw data, so this page is where a wrong answer has to stop. */
describe.each([
  { step: 'request', who: 'Aroha', path: () => '/request-quotes', button: /^Send to 3 forwarders/, amount: '0' },
  { step: 'quote', who: 'Tasman', path: () => `/shipments/${sample(3)}/quote`, button: /^Send quote: 3,000/, amount: '0' },
  { step: 'accept', who: 'Aroha', path: () => `/shipments/${sample(2)}`, button: /^Accept 2,100/, amount: '0' },
  { step: 'book', who: 'Aroha', path: () => `/shipments/${sample(2)}/book`, button: /^Book and lock 2,100/, amount: `2100${PUCK}` },
  { step: 'confirm', who: 'Tasman', path: () => `/shipments/${sample(2)}/confirm`, button: /^Confirm and pay 21/, amount: `21${PUCK}` },
  { step: 'scan-in', who: 'Maasvlakte', path: () => `/shipments/${sample(1)}/scan-in`, button: /^Scan in 3 of 3/, amount: '0' },
])('the $step step', ({ step, who, path, button, amount }) => {
  const asked = async (answered: { signer?: string; amount?: string }) => {
    actAs(who);
    const now = Math.floor(Date.now() / 180_000);
    if (step === 'book') changed('/api/shipments', agreed);
    if (step === 'confirm') changed('/api/shipments', booked(now));
    const others = mode.fetch;
    mode.fetch = (to, init) => (init?.method === 'POST' ? Promise.resolve(Response.json({
      id: 'r1', signer: walletOf(who), link: 'grid://localhost:8000/1/d/grids/x', amount, network_fee: '1', expires_at: now + 20, platform_fee: null, ...answered,
    })) : others(to, init));
    const user = userEvent.setup();
    open(path());
    if (step === 'request') await screen.findByText(/^block /);
    if (step === 'scan-in') await user.click(await screen.findByRole('button', { name: 'All of them' }));
    await user.click(await screen.findByRole('button', { name: button }));
  };

  it('opens the signing page when the answer is what was asked for', async () => {
    await asked({});
    await waitFor(() => expect(window.location.pathname).toBe('/sign'));
  });

  it.each([{ amount: '5' }, { signer: 'ak_other' }])('offers nothing to sign when the answer says %o', async (wrong) => {
    await asked(wrong);
    expect(await screen.findByText(/an answer we don't understand/)).toBeVisible();
    expect(window.location.pathname).not.toBe('/sign');
  });
});
