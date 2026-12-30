import { describe, expect, it } from 'vitest';
import type { Shipment } from '../src/api/schemas.ts';
import { shipmentDetail } from '../src/api/schemas.ts';
import { gajuText, heightAtTime, timeOfHeight } from '../src/ui/format.ts';
import { isMine, maySee, openOffers, paymentParts, route, statusShown, todo } from '../src/ui/shipment.ts';
import { height, newWorld, shown } from '../src/practice/world.ts';
import type { Player } from '../src/ui/company.tsx';
import companies from '../../../demo/companies.json';

const NOW = Date.UTC(2026, 11, 30, 12);
const [paidOut, moving, quoted, fresh] = newWorld(NOW).shipments.map((each) =>
  shipmentDetail.parse(shown(each, NOW))) as [Shipment, Shipment, Shipment, Shipment];
const player = (name: string, role: Player['role']) => {
  const company = companies.find((each) => each.name === name);
  return { ...company, role } as Player;
};
const aroha = player('Aroha Home Goods', 'shipper');
const tasman = player('Tasman Freight Forwarding', 'forwarder');
const nordhaven = player('Nordhaven Logistics', 'forwarder');
const yantian = player('Yantian Terminal Services', 'port');
const maasvlakte = player('Maasvlakte Port Services', 'port');
const brabant = player('Brabant Road Haulage', 'delivery');

it.each([
  [0n, '0'],
  [1n, '0.000000000000000001'],
  [300_000_000_000_000_000n, '0.3'],
  [3_000_000_000_000_000_000n, '3'],
  [123_456_789_000_000_000_000_000_001n, '123456789.000000000000000001'],
])('writes %s puck exactly', (puck, expected) => {
  expect(gajuText(puck)).toBe(expected);
});

it('turns a date into a block and back, about 3 minutes each', () => {
  expect(heightAtTime(NOW + 86_400_000, 1000, NOW)).toBe(1480);
  expect(timeOfHeight(1480, 1000, NOW)).toBe(NOW + 86_400_000);
});

describe('what each company has to do', () => {
  const at = height(NOW);
  it.each([
    ['the shipper compares quotes', quoted, aroha, 'quotesIn'],
    ['the shipper waits for the first quote', fresh, aroha, null],
    ['an invited forwarder quotes', fresh, tasman, 'quote'],
    ['a forwarder that has quoted waits', quoted, tasman, null],
    ['the next port scans in', moving, maasvlakte, 'scanIn'],
    ['a port already paid for has finished', moving, yantian, null],
    ['delivery waits for the ports', moving, brabant, null],
    ['nobody acts on a finished one', paidOut, brabant, null],
  ])('%s', (_name, shipment, me, expected) => {
    expect(todo(shipment, me, at)).toBe(expected);
  });

  it('the shipper books once a price is agreed', () => {
    expect(todo({ ...quoted, status: 'Agreed' }, aroha, at)).toBe('book');
  });
  it('the forwarder confirms a booking', () => {
    expect(todo({ ...moving, status: 'Unconfirmed' }, tasman, at)).toBe('confirm');
  });
  it('delivery is next once every stage is paid', () => {
    const { agreed } = moving;
    const schedule = agreed?.schedule.map((stage) => ({ ...stage, paid: true })) ?? [];
    expect(todo({ ...moving, agreed: agreed && { ...agreed, schedule } }, brabant, at)).toBe('deliver');
  });
  it('an expired quote needs no comparing', () => {
    const last = Math.max(...quoted.offers.map(({ valid_until }) => valid_until ?? 0));
    expect(openOffers(quoted, last)).toHaveLength(1); // still good in its last block
    expect(todo(quoted, aroha, last + 1)).toBeNull();
  });
});

it('shows a forwarder that lost nothing more of the shipment', () => {
  expect(isMine(quoted, nordhaven)).toBe(true);
  expect(isMine(moving, nordhaven)).toBe(false);
  expect(isMine(moving, tasman)).toBe(true);
});

describe('payments', () => {
  const states = (shipment: Shipment) => paymentParts(shipment).map(({ state }) => state);

  it('follow the stages, and add up to the price', () => {
    expect(states(moving)).toEqual(['paid', 'held', 'held']);
    expect(states(paidOut)).toEqual(['paid', 'paid', 'paid']);
    const total = paymentParts(moving).reduce((sum, { amount }) => sum + amount, 0n);
    expect(total).toBe(moving.agreed?.price);
  });

  it('are never paid before they are final', () => {
    const settled_money = moving.money && { ...moving.money, paid: 0n };
    expect(states({ ...moving, settled_money })).toEqual(['releasing', 'held', 'held']);
    expect(statusShown({ ...paidOut, final: false }).id).toBe('status.Releasing');
    expect(statusShown(paidOut).id).toBe('status.Released');
  });

  it.each([
    ['Refunded', false, 'status.Refunding', 'pending'],
    ['Refunded', true, 'status.Refunded', ''],
    ['Resolved', false, 'status.Resolved', 'pending'],
    ['Resolved', true, 'status.Resolved', 'final'],
  ] as const)('%s with final %s does not look settled too soon', (status, final, id, tone) => {
    expect(statusShown({ ...paidOut, status, final })).toEqual({ id, tone });
  });

  it('are rounded on the running total, as the contract does', () => {
    const agreed = moving.agreed && {
      ...moving.agreed, price: 101n,
      schedule: [33, 33].map((pct, index) => ({ location: `P${index}`, pct, paid: false })),
    };
    // 101 × 33% = 33.33, then 101 × 66% = 66.66: 33, 33 and the other 35.
    expect(paymentParts({ ...moving, agreed }).map(({ amount }) => amount)).toEqual([33n, 33n, 35n]);
  });

  it("aren't marked paid by a dispute's settlement", () => {
    const { agreed, money } = moving;
    const settled = money && { ...money, held: 0n, paid: money.price / 2n, refunded: money.price / 2n };
    const schedule = agreed?.schedule.map((stage) => ({ ...stage, paid: false })) ?? [];
    const resolved = { ...moving, status: 'Resolved' as const, agreed: agreed && { ...agreed, schedule }, money: settled, settled_money: settled };
    expect(states(resolved)).toEqual(['unpaid', 'unpaid', 'unpaid']);
  });

  it('left over after a refund were not paid', () => {
    const money = moving.money && { ...moving.money, held: 0n, refunded: moving.money.held };
    expect(states({ ...moving, money, settled_money: money })).toEqual(['paid', 'unpaid', 'unpaid']);
  });
});

describe('the route', () => {
  const now = (shipment: Shipment) => route(shipment).find((stop) => stop.now)?.place;
  it('starts at the origin', () => {
    expect(route(fresh).map(({ place, reached }) => [place, reached])).toEqual([['CNYTN', false], ['NLTLB', false]]);
    expect(now(fresh)).toBe('CNYTN');
  });
  it('stops where it was last scanned', () => {
    expect(now(moving)).toBe('CNYTN');
    expect(route(moving).map(({ reached }) => reached)).toEqual([true, false, false]);
  });
  it('ends when delivered', () => {
    expect(now(paidOut)).toBeUndefined();
    expect(route(paidOut).every(({ reached }) => reached)).toBe(true);
  });
});

describe("rivals' offers", () => {
  const entry = (event: string, details: Record<string, string>) =>
    ({ event, details, caller: 'ak_x', tx_hash: 'th_x', height: 1, time: 1, final: true });

  it.each(['Quoted', 'Countered', 'Declined'])('%s is for the shipper and that forwarder', (event) => {
    const forNordhaven = entry(event, { invitee: nordhaven.wallet });
    expect([aroha, nordhaven, tasman].map((me) => maySee(forNordhaven, me))).toEqual([true, true, false]);
  });
  it('leave the rest of the story to everyone', () => {
    expect(maySee(entry('QuoteCreated', {}), tasman)).toBe(true);
  });
});
