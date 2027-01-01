import { expect, it } from 'vitest';
import { shipmentDetail } from '../src/api/schemas.ts';
import { type Action, type World, height, newWorld, open, shown, sign, signing, tick } from '../src/practice/world.ts';
import { BLOCK_MS } from '../src/ui/format.ts';
import { paymentParts } from '../src/ui/shipment.ts';
import companies from '../../../demo/companies.json';

const NOW = Date.UTC(2026, 11, 30, 12);
const DAY = 86_400_000;
const wallet = (name: string) => companies.find((each) => each.name.startsWith(name))?.wallet ?? '';
const [tasman, nordhaven] = [wallet('Tasman'), wallet('Nordhaven')];
const quoteFrom = (signer: string, shipment: string): Action => ({
  kind: 'quote', shipment,
  body: {
    signer, price: `3000${'0'.repeat(18)}`, schedule: [{ location: 'CNYTN', pct: 20 }], deadline: height(NOW + 20 * DAY),
    attestors: [wallet('Yantian')], valid_until: height(NOW + DAY),
  },
});

/** Opens a step, and signs it unless it's refused. Returns the refusal, if any. */
function take(world: World, action: Action, now: number) {
  const opened = open(world, action, now);
  if (typeof opened === 'string') return opened;
  sign(world, opened.id, now);
  tick(world, now + 2000);
  return opened;
}
const seen = (world: World, index: number, now = NOW) => {
  const shipment = world.shipments[index];
  if (!shipment) throw new Error('no such sample');
  return shipmentDetail.parse(shown(shipment, now));
};

it('takes a shipment from a quote to confirmed, and keeps every step in order', () => {
  const world = newWorld(NOW);
  const { id } = seen(world, 3);
  take(world, quoteFrom(tasman, id), NOW);
  const hash = seen(world, 3).offers[0]?.terms_hash ?? '';
  expect(take(world, { kind: 'book', shipment: id }, NOW + 5000)).toBe('BAD_STATE'); // nothing agreed yet
  take(world, { kind: 'accept', shipment: id, body: { forwarder: tasman, terms_hash: hash } }, NOW + 10_000);
  expect(take(world, { kind: 'book', shipment: id }, NOW + 20_000)).toMatchObject({ amount: `3000${'0'.repeat(18)}` });
  expect(take(world, { kind: 'confirm', shipment: id }, NOW + 30_000)).toMatchObject({
    signer: tasman, amount: `30${'0'.repeat(18)}`, platform_fee: { rate_bps: 100 },
  });
  const done = seen(world, 3, NOW + 60_000);
  expect([done.status, done.forwarder, done.money?.held, done.money?.fee]).toEqual(['Funded', tasman, 3000n * 10n ** 18n, 30n * 10n ** 18n]);
  expect(done.timeline.map(({ event }) => event)).toEqual([
    'QuoteCreated', 'Quoted', 'Accepted', 'Booked', 'EscrowBooked', 'StatusChanged', 'Confirmed', 'FeePaid',
  ]);
});

it('refuses what the contracts would', () => {
  const world = newWorld(NOW);
  const [quoted, fresh] = [seen(world, 2), seen(world, 3)];
  const accept = (terms_hash: string): Action => ({ kind: 'accept', shipment: quoted.id, body: { forwarder: nordhaven, terms_hash } });
  const hash = quoted.offers[1]?.terms_hash ?? '';
  expect(open(world, quoteFrom(tasman, quoted.id), NOW)).toBe('NOT_YOUR_TURN');
  expect(open(world, accept('#other'), NOW)).toBe('TERMS_CHANGED');
  expect(open(world, accept(hash), NOW + 40 * DAY)).toBe('OFFER_EXPIRED');
  expect(open(world, accept(hash), NOW + 29 * DAY)).toHaveProperty('id'); // the samples last a month
  expect(open(world, { kind: 'confirm', shipment: fresh.id }, NOW)).toBe('BAD_STATE');
});

it('refuses to book or confirm once the contracts would', () => {
  const world = newWorld(NOW);
  const { id } = seen(world, 3);
  take(world, quoteFrom(tasman, id), NOW); // to be delivered within 20 days
  take(world, { kind: 'accept', shipment: id, body: { forwarder: tasman, terms_hash: seen(world, 3).offers[0]?.terms_hash ?? '' } }, NOW + 5000);
  const book: Action = { kind: 'book', shipment: id };
  expect(open(world, book, NOW + 20 * DAY)).toBe('BAD_DEADLINE');
  take(world, book, NOW + 10_000);
  const confirm: Action = { kind: 'confirm', shipment: id };
  const last = NOW + DAY; // 480 blocks
  expect(open(world, confirm, last + BLOCK_MS)).toBe('CONFIRM_EXPIRED');
  // Opened in time, but signed too late to be in the last block.
  const opened = open(world, confirm, last) as { id: string };
  sign(world, opened.id, last + BLOCK_MS);
  tick(world, last + BLOCK_MS + 2000);
  expect(signing(world, opened.id, last + BLOCK_MS + 2000)?.succeeded).toBe(false);
});

it('judges a step by when it was in a block, not by when the tab woke up', () => {
  const world = newWorld(NOW);
  const { id, offers } = seen(world, 2);
  const accept: Action = { kind: 'accept', shipment: id, body: { forwarder: nordhaven, terms_hash: offers[1]?.terms_hash ?? '' } };
  sign(world, (open(world, accept, NOW) as { id: string }).id, NOW);
  tick(world, NOW + 40 * DAY); // long after the quote ended
  expect(seen(world, 2).status).toBe('Agreed');
});

it('keeps one request for each company, and waits for its last transaction', () => {
  const world = newWorld(NOW);
  const [first, second] = [1, 2].map(() => open(world, quoteFrom(tasman, seen(world, 3).id), NOW) as { id: string });
  expect(signing(world, first?.id ?? '', NOW)?.state).toBe('replaced');
  sign(world, first?.id ?? '', NOW);
  expect(signing(world, first?.id ?? '', NOW)?.state).toBe('replaced'); // too late to sign it
  sign(world, second?.id ?? '', NOW);
  expect(open(world, quoteFrom(tasman, seen(world, 3).id), NOW + 100)).toBe('TRANSACTION_IN_PROGRESS');
});

it('undoes a quote that arrives after another was accepted', () => {
  const world = newWorld(NOW);
  const { id } = seen(world, 3);
  take(world, quoteFrom(tasman, id), NOW);
  const late = open(world, quoteFrom(nordhaven, id), NOW + 5000) as { id: string };
  take(world, { kind: 'accept', shipment: id, body: { forwarder: tasman, terms_hash: seen(world, 3).offers[0]?.terms_hash ?? '' } }, NOW + 6000);
  sign(world, late.id, NOW + 10_000);
  tick(world, NOW + 12_000);
  expect(signing(world, late.id, NOW + 12_000)).toMatchObject({ state: 'included', succeeded: false });
  expect(seen(world, 3).status).toBe('Agreed');
});

/** The sample past Yantian: 3,000 agreed, 600 of it paid. */
const scan = (world: World, signer = 'Maasvlakte', location = 'NLRTM', packages = ['P1', 'P2', 'P3']): Action =>
  ({ kind: 'scan-in', shipment: seen(world, 1).id, body: { signer: wallet(signer), location, packages, note: '' } });
const deliver = (world: World, code?: string, packages = ['P1', 'P2', 'P3']): Action =>
  ({ kind: 'deliver', shipment: seen(world, 1).id, body: { signer: wallet('Brabant'), packages, note: '', ...(code !== undefined && { code }) } });

it('always adds up to the price, and pays nothing before it is final', () => {
  const world = newWorld(NOW);
  const states = (now: number) => {
    const shipment = seen(world, 1, now);
    const parts = paymentParts(shipment);
    const { money, settled_money: settled } = shipment;
    expect(parts.reduce((sum, { amount }) => sum + amount, 0n)).toBe(money?.price);
    expect((money?.held ?? 0n) + (money?.paid ?? 0n)).toBe(money?.price);
    const said = parts.filter(({ state }) => state === 'paid').reduce((sum, { amount }) => sum + amount, 0n);
    expect(said).toBe(settled?.paid);
    return parts.map(({ state }) => state);
  };
  expect(states(NOW)).toEqual(['paid', 'held', 'held']);
  take(world, scan(world), NOW);
  expect(states(NOW + 2000)).toEqual(['paid', 'releasing', 'held']);
  expect(states(NOW + 5999)).toEqual(['paid', 'releasing', 'held']);
  expect(states(NOW + 6000)).toEqual(['paid', 'paid', 'held']);
  take(world, deliver(world, world.shipments[1]?.code ?? ''), NOW + 10_000);
  expect(states(NOW + 12_000)).toEqual(['paid', 'paid', 'releasing']);
  expect(states(NOW + 16_000)).toEqual(['paid', 'paid', 'paid']);
  expect(seen(world, 1, NOW + 16_000).status).toBe('Released');
});

it.each([
  ['no code', false, ['P1', 'P2', 'P3']],
  ['a package short', true, ['P1', 'P3']],
  ['one package given twice', true, ['P1', 'P1', 'P3']],
])('keeps the last payment locked with %s', (_name, hasCode, packages) => {
  const world = newWorld(NOW);
  take(world, scan(world), NOW);
  take(world, deliver(world, hasCode ? world.shipments[1]?.code ?? '' : undefined, packages), NOW + 10_000);
  const { status, money } = seen(world, 1, NOW + 20_000);
  expect([status, money?.held]).toEqual(['Delivered', 1500n * 10n ** 18n]);
});

it('pays a stage only at its own place', () => {
  const world = newWorld(NOW);
  take(world, scan(world, 'Yantian', 'CNYTN'), NOW); // paid already
  expect(seen(world, 1, NOW + 10_000).money?.paid).toBe(600n * 10n ** 18n);
});

it('refuses a scan or delivery the API or the contract would', () => {
  const world = newWorld(NOW);
  expect(open(world, scan(world, 'Aroha'), NOW)).toBe('UNAUTHORIZED');
  expect(open(world, scan(world, 'Maasvlakte', 'NLRTM', ['P4']), NOW)).toBe('UNKNOWN_PACKAGE');
  expect(open(world, { ...scan(world), shipment: seen(world, 3).id } as Action, NOW)).toBe('BAD_STATE');
  const code = world.shipments[1]?.code ?? '';
  const wrong = code === '000000' ? '111111' : '000000';
  for (let tries = 0; tries < 5; tries += 1) expect(open(world, deliver(world, wrong), NOW)).toBe('WRONG_DELIVERY_CODE');
  expect(open(world, deliver(world, code), NOW)).toBe('DELIVERY_CODE_LOCKED');
  expect(open(world, deliver(world), NOW)).toHaveProperty('id'); // still possible without it
  expect(open(world, scan(world), NOW + 10_000)).toHaveProperty('id');
});
