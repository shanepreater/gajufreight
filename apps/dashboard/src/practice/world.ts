/**
 * A pretend chain in the browser. It answers in the API's own format, so every screen runs the
 * same code as live. It follows the contracts' order of events, and enforces only the rules that
 * someone using the screens can run into.
 */
import companies from '../../../../demo/companies.json';
import type { Acceptance, NewCheckpoint, NewDelivery, NewQuote, NewRequest } from '../api/schemas.ts';
import { BLOCK_MS } from '../ui/format.ts';
import { feeOn, sharesOf, stakeOn } from '../ui/shipment.ts';

const STORED = 'gf-practice-3'; // raise the number when the shape changes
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
  /** The customer's, from booking on. */
  code: string | null;
  wrongCodes: number;
}
/** One thing a company can sign, and what it sends to ask for it. */
export type Action =
  | { kind: 'request'; body: NewRequest }
  | { kind: 'quote'; shipment: string; body: NewQuote }
  | { kind: 'accept'; shipment: string; body: Acceptance }
  | { kind: 'book' | 'confirm'; shipment: string }
  | { kind: 'scan-in'; shipment: string; body: NewCheckpoint }
  | { kind: 'deliver'; shipment: string; body: NewDelivery & { code?: string } };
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
    const player = new Player({ id: address('ct'), request, requestedAt: time, events: [], code: null, wrongCodes: 0 }, time, tx);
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
    this.shipment.code = String(crypto.getRandomValues(new Uint32Array(1))[0] ?? 0).padStart(6, '0').slice(-6);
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

  /** Pays the next stage, if this is its place (release_milestone). */
  scanIn(port: string, location: string): this {
    const { terms: { price, schedule } } = agreedIn(this.shipment);
    const next = sharesOf(BigInt(price), schedule)[stagesPaid(this.shipment)];
    this.add(port, [
      ['CheckpointAdded', { attestor: port, kind: 'ScanIn', location }],
      ...(next?.place === location ? [['MilestonePaid', { location, amount: next.amount.toString() }] as [string, Record<string, string>]] : []),
    ]);
    return this;
  }

  /** Without the code or a package, the last payment waits (confirm_delivery). */
  deliver(driver: string, proven: boolean): this {
    this.add(driver, [
      ['CheckpointAdded', { attestor: driver, kind: 'Delivery', location: 'DELIVERED' }],
      ['StatusChanged', { status: proven ? 'Released' : 'Delivered' }],
    ]);
    return this;
  }
}

const offerFrom = ({ events }: PracticeShipment, forwarder: string | undefined) =>
  events.findLast(({ event, caller }) => event === 'Quoted' && caller === forwarder);

const stagesPaid = ({ events }: PracticeShipment) => events.filter(({ event }) => event === 'MilestonePaid').length;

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

  const first = terms(1200n, -5);
  const HOUR = 3_600_000;
  const quotesEnd = height(now + 30 * DAY); // so there's something to accept until long after the first visit
  const paidOut = Player.open(request(['Desk lamps'], -5), now - 50 * DAY)
    .after(DAY).quote(tasman, first, quotesEnd)
    .after(DAY).accept(tasman).after(HOUR).book().after(HOUR).confirm()
    .after(3 * DAY).scanIn(yantian, 'CNYTN')
    .after(26 * DAY).scanIn(maasvlakte, 'NLRTM')
    .after(3 * DAY).deliver(brabant, true);
  const second = terms(3000n, 24);
  const moving = Player.open(request(['Glassware', 'Table lamps', 'Cushions'], 24), now - 14 * DAY)
    .after(DAY).quote(tasman, second, quotesEnd)
    .after(DAY).accept(tasman).after(HOUR).book().after(HOUR).confirm()
    .after(4 * DAY).scanIn(yantian, 'CNYTN');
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
    case 'scan-in':
    case 'deliver':
      if (status !== 'Funded' && status !== 'InTransit') return 'BAD_STATE';
      return agreedIn(found).terms.attestors.includes(signer) ? null : 'UNAUTHORIZED';
  }
}

/** Who must sign, what it sends, and the price GajuFreight's fee is worked out from. */
function costOf(world: World, action: Action): { signer: string; amount: bigint; feeFrom?: bigint } {
  if (action.kind === 'request' || action.kind === 'quote') {
    return { signer: action.body.signer, amount: 0n, ...(action.kind === 'quote' && { feeFrom: BigInt(action.body.price) }) };
  }
  if (action.kind === 'scan-in' || action.kind === 'deliver') return { signer: action.body.signer, amount: 0n };
  const found = world.shipments.find(({ id }) => id === action.shipment);
  const shipper = found?.request.signer ?? '';
  if (action.kind === 'accept' || !found?.events.some(({ event }) => event === 'Accepted')) return { signer: shipper, amount: 0n };
  const { forwarder, terms } = agreedIn(found);
  const price = BigInt(terms.price);
  return action.kind === 'book' ? { signer: shipper, amount: price }
    : { signer: forwarder, amount: stakeOn(price, FEES), feeFrom: price };
}

const isLabelled = ({ request }: PracticeShipment, label: string) =>
  request.goods.packages.some((_, index) => label === `P${index + 1}`);

/** What the API checks before a scan is signed, as the chain never sees the labels or the code. */
function notProven(world: World, action: Action): string | null {
  if (action.kind !== 'scan-in' && action.kind !== 'deliver') return null;
  const found = world.shipments.find(({ id }) => id === action.shipment);
  if (!found || !action.body.packages.every((label) => isLabelled(found, label))) return 'UNKNOWN_PACKAGE';
  if (action.kind === 'scan-in' || action.body.code === undefined) return null;
  if (found.wrongCodes >= 5) return 'DELIVERY_CODE_LOCKED';
  if (action.body.code === found.code) return null;
  found.wrongCodes += 1;
  return 'WRONG_DELIVERY_CODE';
}

/** Opens a signing request, or returns why it's refused. It changes nothing until it's signed. */
export function open(world: World, action: Action, now: number) {
  const { signer, amount, feeFrom } = costOf(world, action);
  // A company's last transaction must be in a block before its next.
  if (world.requests.some((each) => each.signer === signer && each.signedAt !== null && !each.done)) return 'TRANSACTION_IN_PROGRESS';
  const refusal = refusalOf(world, action, signer, now);
  if (refusal) return refusal;
  const unproven = notProven(world, action);
  if (unproven) return unproven;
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
    case 'scan-in': player.scanIn(action.body.signer, action.body.location); break;
    case 'deliver': {
      const { signer, packages, code } = action.body;
      player.deliver(signer, code !== undefined && new Set(packages).size === found.request.goods.packages.length);
      break;
    }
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
  for (const { event, details } of events) {
    if (event === 'Quoted') status = 'Quoted';
    if (event === 'Accepted') [status, forwarder] = ['Agreed', details.invitee ?? null];
    if (event === 'Booked') status = 'Unconfirmed';
    if (event === 'StatusChanged') status = details.status ?? status;
    if (event === 'CheckpointAdded' && details.kind === 'ScanIn') status = 'InTransit';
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
    agreed: accepted ? withPaid(accepted, stagesPaid(shipment)) : null,
    money: accepted ? moneyAfter(events, accepted.price) : null,
    settled_money: accepted ? moneyAfter(events.filter((event) => isFinal(event, now)), accepted.price) : null,
    requested_at: requestedAt,
    final: timeline.every(({ final }) => final),
    latest: timeline.at(-1) ?? null,
    dispute: request.dispute,
    timeline,
  };
}

const withPaid = (terms: PracticeTerms, paid: number) => ({
  ...terms,
  schedule: terms.schedule.map((stage, index) => ({ ...stage, paid: index < paid })),
  replace: null,
});
