/**
 * A pretend chain in the browser. It answers in the API's own format, so every screen runs the
 * same code as live. It follows the contracts' order of events, and enforces only the rules that
 * someone using the screens can run into.
 */
import companies from '../../../../demo/companies.json';
import type { Acceptance, NewQuote, NewRequest } from '../api/schemas.ts';
import { BLOCK_MS } from '../ui/format.ts';
import { feeOn, stakeOn } from '../ui/shipment.ts';

const STORED = 'gf-practice-2'; // raise the number when the shape changes
const INCLUDED_MS = 1500;
const FINAL_MS = 6000;
const DAY = 86_400_000;
const GAJU = 10n ** 18n;
/** As the platform sets them (platform.aes). */
const FEES = { fee_bps: 100, min_fee: GAJU, cap_bps: 1000, bond_bps: 0, confirm_window: 480 };
export const feesAnswer = { ...FEES, min_fee: FEES.min_fee.toString() };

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
  validUntil?: number;
}
interface PracticeShipment {
  id: string;
  request: NewRequest;
  requestedAt: number;
  events: PracticeEvent[];
}
/** One thing a company can sign, and what it sends to ask for it. */
export type Action =
  | { kind: 'request'; body: NewRequest }
  | { kind: 'quote'; shipment: string; body: NewQuote }
  | { kind: 'accept'; shipment: string; body: Acceptance }
  | { kind: 'book' | 'confirm'; shipment: string };
interface PracticeRequest {
  id: string;
  signer: string;
  action: Action;
  tx: string;
  openedAt: number;
  signedAt: number | null;
  replaced: boolean;
  /** In a block. If `refused`, the contract undid it, as something else got there first. */
  done: boolean;
  refused: boolean;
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

/** Adds a shipment's steps, in the contracts' own events. The samples and a real person both use it. */
class Player {
  constructor(readonly shipment: PracticeShipment, private time: number, private readonly tx?: string) {}

  static open(request: NewRequest, time: number, tx?: string): Player {
    const player = new Player({ id: address('ct'), request, requestedAt: time, events: [] }, time, tx);
    player.add(request.signer, [['QuoteCreated', { requester: request.signer }]]);
    return player;
  }

  private add(caller: string, events: [string, Record<string, string>][], offer?: { terms: PracticeTerms; validUntil: number }) {
    const tx = this.tx ?? address('th');
    for (const [event, details] of events) {
      this.shipment.events.push({ event, details, caller, tx, time: this.time, ...offer });
    }
  }

  after(ms: number): this {
    this.time += ms;
    return this;
  }

  quote(forwarder: string, terms: PracticeTerms, validUntil: number): this {
    const details = { invitee: forwarder, terms_hash: address('#').replace('_', ''), round: '0' };
    this.add(forwarder, [['Quoted', details]], { terms, validUntil });
    return this;
  }

  accept(forwarder: string): this {
    this.add(this.shipment.request.signer, [['Accepted', { invitee: forwarder }]]);
    return this;
  }

  book(): this {
    const { signer } = this.shipment.request;
    this.add(signer, [['Booked', { payee: agreedIn(this.shipment).forwarder }], ['EscrowBooked', { payer: signer }]]);
    return this;
  }

  confirm(): this {
    const { forwarder, terms } = agreedIn(this.shipment);
    const fee = feeOn(BigInt(terms.price), FEES).toString();
    const bond = stakeOn(BigInt(terms.price), FEES).toString();
    this.add(forwarder, [
      ['StatusChanged', { status: 'Funded' }], ['Confirmed', { bond, fee }], ['FeePaid', { amount: fee }],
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

const offerFrom = ({ events }: PracticeShipment, forwarder: string | undefined) =>
  events.findLast(({ event, caller }) => event === 'Quoted' && caller === forwarder);

/** Who won, and on what terms. Asked only once an offer has been accepted. */
function agreedIn(shipment: PracticeShipment): { forwarder: string; terms: PracticeTerms } {
  const forwarder = shipment.events.find(({ event }) => event === 'Accepted')?.details.invitee;
  const terms = offerFrom(shipment, forwarder)?.terms;
  if (!forwarder || !terms) throw new Error('nothing agreed yet');
  return { forwarder, terms };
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
  const stage = ({ price }: PracticeTerms, pct: number) => (BigInt(price) * BigInt(pct)) / 100n;

  const first = terms(1200n, -5);
  const HOUR = 3_600_000;
  const quotesEnd = height(now + 30 * DAY); // so there's something to accept until long after the first visit
  const paidOut = Player.open(request(['Desk lamps'], -5), now - 50 * DAY)
    .after(DAY).quote(tasman, first, quotesEnd)
    .after(DAY).accept(tasman).after(HOUR).book().after(HOUR).confirm()
    .after(3 * DAY).scanIn(yantian, 'CNYTN', stage(first, 20))
    .after(26 * DAY).scanIn(maasvlakte, 'NLRTM', stage(first, 30))
    .after(3 * DAY).deliver(brabant);
  const second = terms(3000n, 24);
  const moving = Player.open(request(['Glassware', 'Table lamps', 'Cushions'], 24), now - 14 * DAY)
    .after(DAY).quote(tasman, second, quotesEnd)
    .after(DAY).accept(tasman).after(HOUR).book().after(HOUR).confirm()
    .after(4 * DAY).scanIn(yantian, 'CNYTN', stage(second, 20));
  const quoted = Player.open(request(['Bookshelves', 'Mirrors'], 35), now - 2 * DAY)
    .after(6 * HOUR).quote(tasman, terms(2100n, 33), quotesEnd)
    .after(HOUR).quote(nordhaven, terms(2250n, 31), quotesEnd + 100);
  const fresh = Player.open(request(['Rugs', 'Curtains', 'Bed linen', 'Towels'], 40), now - HOUR);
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

/** Why the contract would refuse this, in its own code, or null. */
function refusalOf(world: World, action: Action, signer: string, now: number): string | null {
  if (action.kind === 'request') return null;
  const found = world.shipments.find(({ id }) => id === action.shipment);
  if (!found) return 'UNKNOWN_SHIPMENT';
  const { status } = shown(found, now);
  const open = status === 'Requested' || status === 'Quoted';
  switch (action.kind) {
    case 'quote':
      return !open ? 'BAD_STATE' : offerFrom(found, signer) ? 'NOT_YOUR_TURN' : null;
    case 'accept': {
      const offer = offerFrom(found, action.body.forwarder);
      if (!open || !offer) return 'BAD_STATE';
      if (offer.details.terms_hash !== action.body.terms_hash) return 'TERMS_CHANGED';
      return (offer.validUntil ?? 0) < height(now) ? 'OFFER_EXPIRED' : null;
    }
    case 'book':
      if (status !== 'Agreed') return 'BAD_STATE';
      return agreedIn(found).terms.deadline <= height(now) ? 'BAD_DEADLINE' : null;
    case 'confirm': {
      if (status !== 'Unconfirmed') return 'BAD_STATE';
      const booked = found.events.find(({ event }) => event === 'Booked');
      return height(booked?.time ?? 0) + FEES.confirm_window < height(now) ? 'CONFIRM_EXPIRED' : null;
    }
  }
}

/** Who must sign, what it sends, and the price GajuFreight's fee is worked out from. */
function costOf(world: World, action: Action): { signer: string; amount: bigint; feeFrom?: bigint } {
  if (action.kind === 'request' || action.kind === 'quote') {
    return { signer: action.body.signer, amount: 0n, ...(action.kind === 'quote' && { feeFrom: BigInt(action.body.price) }) };
  }
  const found = world.shipments.find(({ id }) => id === action.shipment);
  const shipper = found?.request.signer ?? '';
  if (action.kind === 'accept' || !found?.events.some(({ event }) => event === 'Accepted')) return { signer: shipper, amount: 0n };
  const { forwarder, terms } = agreedIn(found);
  const price = BigInt(terms.price);
  return action.kind === 'book' ? { signer: shipper, amount: price }
    : { signer: forwarder, amount: stakeOn(price, FEES), feeFrom: price };
}

/** Opens a signing request, or returns why it's refused. It changes nothing until it's signed. */
export function open(world: World, action: Action, now: number) {
  const { signer, amount, feeFrom } = costOf(world, action);
  // A company's last transaction must be in a block before its next.
  if (world.requests.some((each) => each.signer === signer && each.signedAt !== null && !each.done)) return 'TRANSACTION_IN_PROGRESS';
  const refusal = refusalOf(world, action, signer, now);
  if (refusal) return refusal;
  for (const each of world.requests) {
    if (each.signer === signer && each.signedAt === null) each.replaced = true;
  }
  const request: PracticeRequest = {
    id: crypto.randomUUID(), signer, action, tx: address('th'), openedAt: now, signedAt: null, replaced: false, done: false, refused: false,
  };
  world.requests.push(request);
  return {
    id: request.id,
    signer,
    link: `grid://practice/${request.id}`, // never shown as a link: there's no wallet to open
    amount: amount.toString(),
    network_fee: '200000000000000',
    expires_at: height(now) + 20,
    platform_fee: feeFrom === undefined ? null : {
      amount: feeOn(feeFrom, FEES).toString(), rate_bps: FEES.fee_bps, minimum: FEES.min_fee.toString(),
    },
  };
}

export function sign(world: World, id: string, now: number) {
  const request = world.requests.find((each) => each.id === id);
  if (request && request.signedAt === null && !request.replaced && !isExpired(request, now)) request.signedAt = now;
}

const isExpired = ({ openedAt }: PracticeRequest, now: number) => now > openedAt + 20 * BLOCK_MS;

/** Puts signed requests into effect once their pretend block has come. */
export function tick(world: World, now: number) {
  for (const request of world.requests) {
    if (request.done || request.signedAt === null) continue;
    const included = request.signedAt + INCLUDED_MS;
    if (now < included) continue;
    // Judged as at its block: the tab may have been asleep since.
    request.refused = refusalOf(world, request.action, request.signer, included) !== null;
    if (!request.refused) play(world, request.action, included, request.tx);
    request.done = true;
  }
}

function play(world: World, action: Action, time: number, tx: string) {
  if (action.kind === 'request') {
    world.shipments.push(Player.open(action.body, time, tx).shipment);
    return;
  }
  const found = world.shipments.find(({ id }) => id === action.shipment);
  if (!found) return;
  const player = new Player(found, time, tx);
  switch (action.kind) {
    case 'quote': {
      const { signer, valid_until, ...terms } = action.body;
      player.quote(signer, terms, valid_until);
      break;
    }
    case 'accept': player.accept(action.body.forwarder); break;
    case 'book': player.book(); break;
    case 'confirm': player.confirm(); break;
  }
}

export function signing(world: World, id: string, now: number) {
  const request = world.requests.find((each) => each.id === id);
  if (!request) return null;
  const { signedAt, tx } = request;
  const age = signedAt === null ? -1 : now - signedAt;
  const state = signedAt === null ? (request.replaced ? 'replaced' : isExpired(request, now) ? 'expired' : 'waiting')
    : age < INCLUDED_MS ? 'submitted' : age < FINAL_MS ? 'included' : 'final';
  const mined = age >= INCLUDED_MS && signedAt !== null;
  return {
    state,
    tx_hash: signedAt === null ? null : tx,
    height: mined ? height(signedAt + INCLUDED_MS) : null,
    succeeded: mined ? !request.refused : null,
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
export function shown(shipment: PracticeShipment, now: number) {
  const { id, request, requestedAt, events } = shipment;
  let status = 'Requested';
  let forwarder: string | null = null;
  const offers = request.invited.map((invitee) => {
    const quoted = offerFrom(shipment, invitee);
    return {
      forwarder: invitee,
      terms: quoted?.terms ? withPaid(quoted.terms, 0) : null,
      valid_until: quoted?.validUntil ?? null,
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
  const accepted = offerFrom(shipment, forwarder ?? undefined)?.terms;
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
