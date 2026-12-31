/**
 * A pretend chain in the browser. It answers in the API's own format, so every screen runs the
 * same code as live. It follows the contracts' order of events, but it doesn't enforce their rules.
 */
import companies from '../../../../demo/companies.json';
import type { NewRequest } from '../api/schemas.ts';
import { BLOCK_MS } from '../ui/format.ts';

const STORED = 'gf-practice-1'; // raise the number when the shape changes
const INCLUDED_MS = 1500;
const FINAL_MS = 6000;
const DAY = 86_400_000;
const GAJU = 10n ** 18n;

export const height = (ms: number) => Math.floor(ms / BLOCK_MS);

interface PracticeTerms {
  price: string;
  schedule: { location: string; pct: number }[];
  deadline: number;
  attestors: string[];
}
interface PracticeEvent {
  event: string;
  details: Record<string, string>;
  caller: string;
  tx: string;
  time: number;
  terms?: PracticeTerms;
}
interface PracticeShipment {
  id: string;
  request: NewRequest;
  requestedAt: number;
  events: PracticeEvent[];
}
interface PracticeRequest {
  id: string;
  signer: string;
  body: NewRequest;
  tx: string;
  openedAt: number;
  signedAt: number | null;
  done: boolean;
}
export interface World {
  shipments: PracticeShipment[];
  requests: PracticeRequest[];
}

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const address = (prefix: string) =>
  `${prefix}_${Array.from(crypto.getRandomValues(new Uint8Array(50)), (byte) => ALPHABET[byte % 58]).join('')}`;

const walletOf = (name: string) => {
  const wallet = companies.find((company) => company.name === name)?.wallet;
  if (!wallet) throw new Error(`${name} has no wallet in demo/companies.json`);
  return wallet;
};

const sum = (price: string, pct: number) => (BigInt(price) * BigInt(pct)) / 100n;
const least = (a: bigint, b: bigint) => (a < b ? a : b);

/** Plays a whole shipment out, a step at a time, so the seeds follow the same path as a real one. */
class Player {
  readonly shipment: PracticeShipment;

  constructor(request: NewRequest, private time: number, tx = address('th')) {
    this.shipment = { id: address('ct'), request, requestedAt: time, events: [] };
    this.add(request.signer, [['QuoteCreated', { requester: request.signer }]], tx);
  }

  private add(caller: string, events: [string, Record<string, string>][], tx = address('th'), terms?: PracticeTerms) {
    for (const [event, details] of events) {
      this.shipment.events.push({ event, details, caller, tx, time: this.time, ...(terms && { terms }) });
    }
  }

  after(ms: number): this {
    this.time += ms;
    return this;
  }

  quote(forwarder: string, terms: PracticeTerms): this {
    const details = { invitee: forwarder, terms_hash: `#${'0'.repeat(64)}`, round: '0' };
    this.add(forwarder, [['Quoted', details]], undefined, terms);
    return this;
  }

  /** The shipper accepts and pays, and the forwarder confirms. */
  book(forwarder: string, terms: PracticeTerms): this {
    const { signer } = this.shipment.request;
    // 1%, at least 1 Gaju, never above 10% of the price (ADR 0018).
    const onePct = sum(terms.price, 1);
    const fee = least(onePct > GAJU ? onePct : GAJU, sum(terms.price, 10)).toString();
    this.add(signer, [['Accepted', { invitee: forwarder }]]);
    this.after(3_600_000).add(signer, [['Booked', { payee: forwarder }], ['EscrowBooked', { payer: signer }]]);
    this.after(3_600_000).add(forwarder, [
      ['StatusChanged', { status: 'Funded' }], ['Confirmed', { bond: fee, fee }], ['FeePaid', { amount: fee }],
    ]);
    return this;
  }

  scanIn(port: string, location: string, amount: bigint): this {
    this.add(port, [
      ['CheckpointAdded', { attestor: port, kind: 'ScanIn', location }],
      ['MilestonePaid', { location, amount: amount.toString() }],
    ]);
    return this;
  }

  deliver(driver: string): this {
    this.add(driver, [
      ['CheckpointAdded', { attestor: driver, kind: 'Delivery', location: 'DELIVERED' }],
      ['StatusChanged', { status: 'Released' }],
    ]);
    return this;
  }
}

/** One paid out, one on its way, one with quotes in, and one new: something for everyone. */
export function newWorld(now: number): World {
  const shipper = walletOf('Aroha Home Goods');
  const tasman = walletOf('Tasman Freight Forwarding');
  const nordhaven = walletOf('Nordhaven Logistics');
  const yantian = walletOf('Yantian Terminal Services');
  const maasvlakte = walletOf('Maasvlakte Port Services');
  const brabant = walletOf('Brabant Road Haulage');
  const panel = companies.flatMap(({ kinds, wallet }) => (kinds.includes('arbiter') && wallet ? [wallet] : []));
  const request = (packages: string[], days: number): NewRequest => ({
    signer: shipper,
    invited: [tasman, nordhaven],
    consignment: {
      units: [{ count: packages.length, length_mm: 1200, width_mm: 1000, height_mm: 1500, weight_g: 450_000 }],
      origin: 'CNYTN',
      destination: 'NLTLB',
      incoterm: 'FCA',
      deliver_by: height(now + days * DAY),
    },
    dispute: { panel, quorum: 2, window: 1440, fallback: 50, challenge: 480 },
    goods: { packages, deliver_to: 'Lindqvist Retail BV, Lindqvist DC, Kraaivenstraat 21, 5048 AB Tilburg' },
  });
  const terms = (gaju: bigint, days: number): PracticeTerms => ({
    price: (gaju * GAJU).toString(),
    schedule: [{ location: 'CNYTN', pct: 20 }, { location: 'NLRTM', pct: 30 }],
    deadline: height(now + days * DAY),
    attestors: [yantian, maasvlakte, brabant],
  });
  const stage = ({ price }: PracticeTerms, pct: number) => sum(price, pct);

  const first = terms(1200n, -5);
  const paidOut = new Player(request(['Desk lamps'], -5), now - 50 * DAY)
    .after(DAY).quote(tasman, first)
    .after(DAY).book(tasman, first)
    .after(3 * DAY).scanIn(yantian, 'CNYTN', stage(first, 20))
    .after(26 * DAY).scanIn(maasvlakte, 'NLRTM', stage(first, 30))
    .after(3 * DAY).deliver(brabant);
  const second = terms(3000n, 24);
  const moving = new Player(request(['Glassware', 'Table lamps', 'Cushions'], 24), now - 14 * DAY)
    .after(DAY).quote(tasman, second)
    .after(DAY).book(tasman, second)
    .after(4 * DAY).scanIn(yantian, 'CNYTN', stage(second, 20));
  const quoted = new Player(request(['Bookshelves', 'Mirrors'], 35), now - 2 * DAY)
    .after(6 * 3_600_000).quote(tasman, terms(2100n, 33))
    .after(3_600_000).quote(nordhaven, terms(2250n, 31));
  const fresh = new Player(request(['Rugs', 'Curtains', 'Bed linen', 'Towels'], 40), now - 3_600_000);
  return { shipments: [paidOut, moving, quoted, fresh].map(({ shipment }) => shipment), requests: [] };
}

export function load(now = Date.now()): World {
  try {
    const stored = localStorage.getItem(STORED);
    if (stored) return JSON.parse(stored) as World;
  } catch {
    // Unreadable: start again.
  }
  const world = newWorld(now);
  save(world);
  return world;
}

export const save = (world: World) => localStorage.setItem(STORED, JSON.stringify(world));
export const forget = () => localStorage.removeItem(STORED);

/** Opens a signing request. It changes nothing until it's signed. */
export function open(world: World, body: NewRequest, now: number) {
  const request: PracticeRequest = {
    id: crypto.randomUUID(), signer: body.signer, body, tx: address('th'), openedAt: now, signedAt: null, done: false,
  };
  world.requests.push(request);
  return {
    id: request.id,
    signer: request.signer,
    link: `grid://practice/${request.id}`, // never shown as a link: there's no wallet to open
    amount: '0',
    network_fee: '200000000000000',
    expires_at: height(now) + 20,
  };
}

export function sign(world: World, id: string, now: number) {
  const request = world.requests.find((each) => each.id === id);
  if (request && request.signedAt === null && !isExpired(request, now)) request.signedAt = now;
}

const isExpired = ({ openedAt }: PracticeRequest, now: number) => now > openedAt + 20 * BLOCK_MS;

/** Puts signed requests into effect once their pretend block has come. */
export function tick(world: World, now: number) {
  for (const request of world.requests) {
    if (request.done || request.signedAt === null || now < request.signedAt + INCLUDED_MS) continue;
    world.shipments.push(new Player(request.body, request.signedAt + INCLUDED_MS, request.tx).shipment);
    request.done = true;
  }
}

export function signing(world: World, id: string, now: number) {
  const request = world.requests.find((each) => each.id === id);
  if (!request) return null;
  const { signedAt, tx } = request;
  const age = signedAt === null ? -1 : now - signedAt;
  const state = signedAt === null ? (isExpired(request, now) ? 'expired' : 'waiting')
    : age < INCLUDED_MS ? 'submitted' : age < FINAL_MS ? 'included' : 'final';
  const mined = age >= INCLUDED_MS && signedAt !== null;
  return {
    state,
    tx_hash: signedAt === null ? null : tx,
    height: mined ? height(signedAt + INCLUDED_MS) : null,
    succeeded: mined ? true : null,
  };
}

const isFinal = ({ time }: PracticeEvent, now: number) => now >= time - INCLUDED_MS + FINAL_MS;

/** Where the money is after these events, as the API works it out (shipments.py). */
function moneyAfter(events: PracticeEvent[], price: string) {
  if (!events.some(({ event }) => event === 'Booked')) return null;
  let paid = 0n;
  let fee = '0';
  for (const { event, details } of events) {
    if (event === 'MilestonePaid') paid += BigInt(details.amount ?? 0);
    if (event === 'Confirmed') fee = details.fee ?? '0';
    if (event === 'StatusChanged' && details.status === 'Released') paid = BigInt(price);
  }
  return {
    price, held: (BigInt(price) - paid).toString(), paid: paid.toString(), refunded: '0', arbiters: '0', fee,
  };
}

/** One shipment as `GET /shipments/{id}` gives it. */
export function shown({ id, request, requestedAt, events }: PracticeShipment, now: number) {
  let status = 'Requested';
  let forwarder: string | null = null;
  const offers = request.invited.map((invitee) => {
    const quoted = events.findLast(({ event, caller }) => event === 'Quoted' && caller === invitee);
    return {
      forwarder: invitee,
      terms: quoted?.terms ? withPaid(quoted.terms, 0) : null,
      valid_until: quoted ? height(quoted.time + 5 * DAY) : null,
      terms_hash: quoted?.details.terms_hash ?? null,
      countered_price: null,
      declined: false,
    };
  });
  let stagesPaid = 0;
  for (const { event, details } of events) {
    if (event === 'Quoted') status = 'Quoted';
    if (event === 'Accepted') [status, forwarder] = ['Agreed', details.invitee ?? null];
    if (event === 'Booked') status = 'Unconfirmed';
    if (event === 'StatusChanged') status = details.status ?? status;
    if (event === 'CheckpointAdded' && details.kind === 'ScanIn') status = 'InTransit';
    if (event === 'MilestonePaid') stagesPaid += 1;
  }
  const accepted = events.findLast(({ event, caller }) => event === 'Quoted' && caller === forwarder)?.terms;
  const timeline = events.map(({ event, details, caller, tx, time }) => ({
    event, details, caller, tx_hash: tx, height: height(time), time, final: isFinal({ event, details, caller, tx, time }, now),
  }));
  return {
    id,
    code: `GF-${id.slice(-4).toUpperCase()}`,
    escrow: events.some(({ event }) => event === 'Booked') ? id : null,
    status,
    shipper: request.signer,
    forwarder,
    consignment: request.consignment,
    offers,
    agreed: accepted ? withPaid(accepted, stagesPaid) : null,
    money: accepted ? moneyAfter(events, accepted.price) : null,
    settled_money: accepted ? moneyAfter(events.filter((event) => isFinal(event, now)), accepted.price) : null,
    requested_at: requestedAt,
    final: timeline.every(({ final }) => final),
    latest: timeline.at(-1) ?? null,
    dispute: request.dispute,
    timeline,
  };
}

const withPaid = (terms: PracticeTerms, stagesPaid: number) => ({
  ...terms,
  schedule: terms.schedule.map((stage, index) => ({ ...stage, paid: index < stagesPaid })),
  replace: null,
});
