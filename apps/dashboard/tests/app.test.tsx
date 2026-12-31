import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { mode } from '#mode';
import { App } from '../src/app.tsx';
import { Wallet } from '../src/ui/wallet.tsx';
import { LanguageProvider } from '../src/ui/language.tsx';
import { stageOf } from '../src/screens/sign.tsx';
import type { Shipment, SigningStatus } from '../src/api/schemas.ts';
import companies from '../../../demo/companies.json';

const answer = mode.fetch;
const found = (name: string) => companies.find((each) => each.name.startsWith(name));
const tasman = found('Tasman')?.id ?? '';
const nordhaven = found('Nordhaven')?.wallet ?? '';
beforeEach(() => {
  mode.fetch = answer;
});
/** Practice mode answers everything except the paths given. */
const instead = (answers: Record<string, () => Promise<Response> | Response>) => {
  mode.fetch = vi.fn((path: string, init?: RequestInit) => {
    const other = Object.entries(answers).find(([part]) => path.includes(part));
    return other ? Promise.resolve(other[1]()) : answer(path, init);
  });
};
const open = (path = '/') => {
  window.history.replaceState(null, '', path);
  return render(<App />);
};
/** A choice in the menu. jsdom can't open popovers, so it stays hidden; the browser tests open it. */
const inMenu = (name: string | RegExp) => screen.getByRole('button', { name, hidden: true });
const refuse = (code: string, status: number) => () => Response.json({ code }, { status });

it('always says it is practice, and offers no way to hide it', async () => {
  open();
  const bar = await screen.findByRole('region', { name: 'Practice mode' });
  expect(bar).toHaveTextContent('Nothing here is real');
  expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Start again']);
  await screen.findByRole('table');
  expect(document.title).toBe('Practice: My shipments · GajuFreight');
  expect(screen.queryByText('Testnet demo')).toBeNull();
});

it('shows each company its own work', async () => {
  const user = userEvent.setup();
  open();
  expect(await screen.findByText('2 quotes are in')).toBeVisible();
  await user.click(inMenu('Tasman Freight Forwarding Forwarder'));
  expect(await screen.findByText('New request to quote')).toBeVisible();
  expect(screen.queryByText('2 quotes are in')).toBeNull();
  await user.click(inMenu('Kiwa Global Logistics Forwarder'));
  expect(await screen.findByText('No shipments yet')).toBeVisible();
});

it('changes language, and remembers it', async () => {
  const user = userEvent.setup();
  open();
  await screen.findByRole('table'); // the page is rebuilt once the companies load
  await user.click(inMenu(/^日本語/));
  expect(await screen.findByRole('heading', { level: 1, name: '輸送一覧' })).toBeVisible();
  expect(document.documentElement.lang).toBe('ja-JP');
  expect(localStorage.getItem('gf-language')).toBe('ja-JP');
});

it('sends a request for quotes, from the form to final', async () => {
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
  expect(await screen.findByText('Your request is sent', undefined, { timeout: 12_000 })).toBeVisible();
  await user.click(await screen.findByRole('link', { name: 'View the shipment' }));
  expect(await screen.findByText('Not on its way yet')).toBeVisible();
  expect(await screen.findByText('Table lamps')).toBeVisible();
}, 20_000);

it('says what to fix before anything is sent', async () => {
  const user = userEvent.setup();
  open('/request-quotes');
  const weight = await screen.findByLabelText('Weight each, kg');
  await user.clear(weight);
  await user.selectOptions(screen.getByLabelText('To'), 'CNYTN');
  await user.click(screen.getByRole('button', { name: 'Send to 3 forwarders' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('2 things to fix');
  expect(weight).toBeInvalid();
  expect(weight).toHaveAccessibleDescription('Enter a weight from 0.001 to 100,000');
  expect(screen.getByLabelText('To')).toHaveAccessibleDescription('Choose a different place from where it starts');
});

it('asks for one description for each package, keeping those typed', async () => {
  const user = userEvent.setup();
  open('/request-quotes');
  const count = await screen.findByLabelText('How many');
  await user.type(screen.getByLabelText('Package 2'), ', boxed');
  await user.clear(count);
  expect(screen.queryByLabelText('Package 1')).toBeNull();
  await user.type(count, '4');
  expect(screen.getByLabelText('Package 1')).toHaveValue('Table lamps');
  expect(screen.getByLabelText('Package 2')).toHaveValue('Kitchenware, boxed');
  expect(screen.getByLabelText('Package 4')).toHaveValue('');
});

it('explains a refusal in plain words, and keeps the form', async () => {
  const user = userEvent.setup();
  open('/request-quotes');
  await screen.findByText(/^block /);
  mode.fetch = vi.fn((path: string, init?: RequestInit) =>
    init?.method === 'POST' ? Promise.resolve(refuse('INSUFFICIENT_FUNDS', 409)()) : answer(path, init));
  await user.click(screen.getByRole('button', { name: 'Send to 3 forwarders' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('doesn\'t hold enough');
  expect(screen.getByRole('button', { name: 'Send to 3 forwarders' })).toBeEnabled();
});

it.each([
  ['the test network is down', refuse('CHAIN_UNAVAILABLE', 503), 'The test network isn\'t answering'],
  ['the proxy answers with a web page', () => new Response('<html>', { status: 502 }), 'We couldn\'t reach GajuFreight'],
  ['there is no connection', () => Promise.reject(new TypeError('Failed to fetch')), 'We couldn\'t reach GajuFreight'],
  ['the API is another version', () => Response.json({ shipments: 'none' }), 'an answer we don\'t understand'],
  ['the code is new to us', refuse('BRAND_NEW', 409), 'Something went wrong (BRAND_NEW)'],
])('offers another try when %s', async (_name, reply, words) => {
  const user = userEvent.setup();
  instead({ '/api/shipments': reply });
  open();
  const alert = await screen.findByRole('alert', undefined, { timeout: 4000 });
  expect(alert).toHaveTextContent(words);
  mode.fetch = answer;
  await user.click(within(alert).getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('table')).toBeVisible();
});

it('waits calmly, then shows the list, when the chain has not been read yet', async () => {
  instead({ '/api/shipments': refuse('NOT_READ_YET', 503) });
  open();
  expect(await screen.findByText(/updates by itself/, undefined, { timeout: 4000 })).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Catching up')).toBeVisible();
  mode.fetch = answer;
  expect(await screen.findByRole('table', undefined, { timeout: 7000 })).toBeVisible();
}, 15_000);

it('says when the list is still being read from the chain', async () => {
  instead({ '/api/shipments': () => Response.json({ shipments: [], height: 10, read_to: 4 }) });
  open();
  expect(await screen.findByText(/still reading the chain/)).toBeVisible();
});

it('hides other forwarders\' quotes from a forwarder', async () => {
  const user = userEvent.setup();
  open();
  await user.click(within(await screen.findByRole('list')).getByRole('link', { name: 'View the shipment' }));
  expect(await screen.findByText('2,250 木')).toBeVisible();
  await user.click(inMenu('Tasman Freight Forwarding Forwarder'));
  await waitFor(() => expect(screen.queryByText('2,250 木')).toBeNull());
  expect(screen.getByText('2,100 木')).toBeVisible();
});

/** Practice mode's answers, with each shipment changed on the way. */
const changed = (path: string, change: (shipment: Shipment) => Shipment) => {
  mode.fetch = async (asked, init) => {
    const response = await answer(asked, init);
    if (!asked.startsWith(path)) return response;
    const body = (await response.json()) as Shipment & { shipments?: Shipment[] };
    return Response.json(body.shipments ? { ...body, shipments: body.shipments.map(change) } : change(body));
  };
};
const countered = (shipment: Shipment): Shipment => {
  const entry = {
    event: 'Countered', details: { invitee: nordhaven, price: '1900000000000000000000' }, caller: shipment.shipper,
    tx_hash: 'th_countered', height: 9, time: Date.now(), final: true,
  };
  return { ...shipment, latest: entry, timeline: [...(shipment.timeline ?? []), entry] };
};

it('hides a counter-offer to another forwarder, on both screens', async () => {
  sessionStorage.setItem('gf-company', tasman);
  changed('/api/shipments', countered);
  open();
  await userEvent.click((await screen.findAllByRole('link', { name: /^GF-/ }))[0] as HTMLElement);
  await screen.findByRole('heading', { name: "What's happened" });
  expect(screen.queryByText(/1,900/)).toBeNull();
  await userEvent.click(screen.getAllByRole('link', { name: 'My shipments' })[0] as HTMLElement);
  await screen.findByRole('table');
  expect(screen.queryByText(/1,900/)).toBeNull();
  await userEvent.click(inMenu('Aroha Home Goods Shipper'));
  expect((await screen.findAllByText(/1,900/)).length).toBeGreaterThan(0);
});

it('shows a refund as releasing until it is final', async () => {
  const puck = (gaju: number) => `${gaju}${'0'.repeat(18)}`;
  const before = { price: puck(3000), held: puck(2400), paid: puck(600), refunded: '0', arbiters: '0', fee: '0' };
  changed('/api/shipments/', (shipment) => ({
    ...shipment, status: 'Refunded', final: false,
    settled_money: before, money: { ...before, held: '0', refunded: puck(2400) },
  }) as unknown as Shipment);
  open();
  await userEvent.click((await screen.findAllByRole('link', { name: /^GF-/ }))[2] as HTMLElement);
  expect(await screen.findByText('Refund on its way')).toBeVisible();
  expect(screen.getByText('Releasing').closest('div')).toHaveTextContent('2,400 木');
  expect(screen.queryByText('Refunded or paid to arbiters')).toBeNull();
});

const status = (state: SigningStatus['state'], succeeded: boolean | null = null): SigningStatus => ({
  state, succeeded, tx_hash: null, height: null,
});
it.each([
  ['waiting', status('waiting'), false, false, 'waiting'],
  ['turned down', status('waiting'), true, false, 'turnedDown'],
  ['signed after all', status('submitted'), true, false, 'submitted'],
  ['in a block', status('included', true), false, false, 'included'],
  ['final', status('final', true), false, false, 'done'],
  ['refused by the contract', status('included', false), false, false, 'refused'],
  ['refused, even when final', status('final', false), false, false, 'refused'],
  ['expired', status('expired'), false, false, 'expired'],
  ['forgotten by a restart', undefined, false, true, 'lost'],
])('tells apart a request that is %s', (_name, given, turnedDown, lost, expected) => {
  expect(stageOf(given, turnedDown, lost)).toBe(expected);
});

it('opens the live wallet by link only', () => {
  const request = { id: '1', signer: 'ak_a', link: 'grid://localhost:8000/1/d/grids/x', amount: 0n, network_fee: 1n, expires_at: 1 };
  render(<LanguageProvider><Wallet request={request} /></LanguageProvider>);
  expect(screen.getByRole('link', { name: 'Open in GajuDesk' })).toHaveAttribute('href', request.link);
});

it('never shows a forwarder what a rival quoted', async () => {
  sessionStorage.setItem('gf-company', tasman);
  // Nordhaven has quoted 2,250; Tasman hasn't yet.
  changed('/api/shipments', (shipment) => ({
    ...shipment, latest: null,
    offers: shipment.offers.map((offer) =>
      (offer.forwarder === nordhaven ? offer : { ...offer, terms: null, terms_hash: null, valid_until: null })),
  }));
  open();
  expect((await screen.findAllByText('New request to quote')).length).toBe(2);
  expect(screen.queryByText(/2,[12]50 木|2,100 木/)).toBeNull();
});

const event = (name: string, details: Record<string, string>, final = true) => ({
  event: name, details, caller: nordhaven, tx_hash: 'th_same', height: 9, time: Date.now(), final,
});

it('tells the end of a dispute and a refund in words, one row for each payment', async () => {
  const problems = vi.spyOn(console, 'error');
  changed('/api/shipments/', (shipment) => ({
    ...shipment, status: 'Resolved',
    timeline: [
      event('StatusChanged', { status: 'Disputed' }), event('StatusChanged', { status: 'Resolved' }),
      event('RefundPaid', { amount: '7000000000000000000' }), event('RefundPaid', { amount: '8000000000000000000' }, false),
    ],
  }));
  open();
  await userEvent.click((await screen.findAllByRole('link', { name: /^GF-/ }))[2] as HTMLElement);
  expect(await screen.findByText('In dispute')).toBeVisible();
  expect(screen.getByText('7 木 refunded to Aroha Home Goods')).toBeVisible();
  expect(screen.getByText('8 木 on its way back to Aroha Home Goods')).toBeVisible();
  expect(screen.queryByText(/^Next:/)).toBeNull(); // it isn't going anywhere
  expect(problems).not.toHaveBeenCalled(); // React complains about rows with the same key
});

it('keeps the link to a new shipment after its next event, and stops asking once it is lost', async () => {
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
  await screen.findByRole('link', { name: 'View the shipment' }, { timeout: 12_000 });
  quoted = true;
  await new Promise((done) => setTimeout(done, 5500)); // past the list's next refresh
  expect(screen.getByRole('link', { name: 'View the shipment' })).toBeVisible();

  await user.click(screen.getByRole('link', { name: 'Request quotes' }));
  await screen.findByText(/^block /);
  await user.click(screen.getByRole('button', { name: 'Send to 3 forwarders' }));
  await screen.findByRole('button', { name: 'Sign for me' });
  lost = true;
  await screen.findByText(/lost track/, undefined, { timeout: 5000 });
  const before = asked;
  await new Promise((done) => setTimeout(done, 2500));
  expect(asked).toBe(before);
}, 40_000);

it("doesn't show a company someone else's shipment", async () => {
  const user = userEvent.setup();
  open();
  await user.click((await screen.findAllByRole('link', { name: /^GF-/ }))[2] as HTMLElement); // Tasman won it
  expect(await screen.findByText('Glassware')).toBeVisible();
  await user.click(inMenu('Nordhaven Logistics Forwarder'));
  expect(await screen.findByText('Nordhaven Logistics has no part in this shipment.')).toBeVisible();
  expect(screen.queryByText('Glassware')).toBeNull();
  expect(screen.queryByText(/木/)).toBeNull();
});

it.each([
  ['Booked', /^Booking: /, /^Booked: /],
  ['Confirmed', /is confirming the booking/, /confirmed the booking/],
  ['Cancelled', /refund is on its way/, /was refunded in full/],
])('%s says it is still on its way until it is final', async (name, pending, done) => {
  changed('/api/shipments/', (shipment) => ({
    ...shipment, timeline: [event(name, { fee: '1' }, false), { ...event(name, { fee: '1' }), tx_hash: 'th_2' }],
  }));
  open();
  await userEvent.click((await screen.findAllByRole('link', { name: /^GF-/ }))[2] as HTMLElement);
  expect(await screen.findByText(pending)).toBeVisible();
  expect(screen.getByText(done)).toBeVisible();
});

it('takes a decimal comma in French', async () => {
  const user = userEvent.setup();
  localStorage.setItem('gf-language', 'fr-FR');
  open('/request-quotes');
  const weight = await screen.findByLabelText('Poids unitaire, kg');
  await user.clear(weight);
  await user.type(weight, '450,5');
  await screen.findByText(/^bloc /);
  await user.click(screen.getByRole('button', { name: 'Envoyer à 3 transitaires' }));
  expect(await screen.findByText(/450,5 kg/)).toBeVisible();
});
