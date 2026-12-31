/** What a shipment's facts mean on screen. No wording here: only which message to use. */
import type { Consignment, FeeTerms, ShipmentSummary, Shipment, Status, Terms, TimelineEntry, ToSign } from '../api/schemas.ts';
import type { BadgeTone } from './basics.tsx';
import type { Player } from './company.tsx';
import { BLOCK_MS } from './format.ts';
import type { MessageId } from './language.tsx';

export const STATUS_TONE: Record<Status, BadgeTone> = {
  Requested: 'pending',
  Quoted: 'pending',
  Agreed: 'ok',
  Withdrawn: '',
  Unconfirmed: 'pending',
  Funded: 'ok',
  InTransit: 'custody',
  Delivered: 'custody',
  DisputeFlagged: 'warn',
  Disputed: 'warn',
  Released: 'final',
  Refunded: '',
  Resolved: 'final',
};

/** An end waits to be final before it looks like one: until then its money is still moving. */
export function statusShown({ status, final }: ShipmentSummary): { id: MessageId; tone: BadgeTone } {
  if (!final) {
    if (status === 'Released') return { id: 'status.Releasing', tone: 'pending' };
    if (status === 'Refunded') return { id: 'status.Refunding', tone: 'pending' };
    if (status === 'Resolved') return { id: 'status.Resolved', tone: 'pending' };
  }
  return { id: `status.${status}`, tone: STATUS_TONE[status] };
}

export const packageCount = ({ units }: Pick<Consignment, 'units'>) =>
  units.reduce((sum, { count }) => sum + count, 0);

/** The shipments this company has a part in. */
export function isMine(shipment: ShipmentSummary, { wallet, role }: Player): boolean {
  if (role === 'shipper') return shipment.shipper === wallet;
  if (role === 'forwarder') {
    return shipment.forwarder
      ? shipment.forwarder === wallet
      : shipment.offers.some(({ forwarder }) => forwarder === wallet);
  }
  if (role === 'consignee') return false; // the chain doesn't say who receives: see deliveries.tsx
  return shipment.escrow !== null && (shipment.agreed?.attestors.includes(wallet) ?? false);
}

const NEGOTIATION = new Set(['Quoted', 'Countered', 'Declined']);

/** A forwarder's app doesn't tell it about rivals' offers (HLD §6.8), though all are public on-chain. */
export const maySee = ({ event, details }: TimelineEntry, { role, wallet }: Player) =>
  role !== 'forwarder' || !NEGOTIATION.has(event) || details.invitee === wallet;

/** The offers the shipper can accept now. One it has countered waits for its answer. */
export const openOffers = ({ offers }: ShipmentSummary, height: number) =>
  offers.filter(({ terms, declined, countered_price: asked, valid_until: until }) =>
    terms && !declined && asked === null && (until ?? 0) >= height);

export type Todo = 'quotesIn' | 'book' | 'quote' | 'confirm' | 'scanIn' | 'deliver';

const isMoving = ({ status }: ShipmentSummary) => status === 'Funded' || status === 'InTransit';
const nextStage = ({ agreed }: ShipmentSummary) => agreed?.schedule.find(({ paid }) => !paid);

/** Every scan-in on the way is done, so what's left is the delivery. */
export const isOut = (shipment: ShipmentSummary) => isMoving(shipment) && shipment.agreed !== null && !nextStage(shipment);

/** What this company has to do next on a shipment, if anything. */
export function todo(shipment: ShipmentSummary, me: Player, height: number): Todo | null {
  if (!isMine(shipment, me)) return null;
  const { status } = shipment;
  switch (me.role) {
    case 'shipper':
      if (status === 'Agreed') return 'book';
      return status === 'Quoted' && openOffers(shipment, height).length > 0 ? 'quotesIn' : null;
    case 'forwarder': {
      if (status === 'Unconfirmed') return 'confirm';
      const mine = shipment.offers.find(({ forwarder }) => forwarder === me.wallet);
      const asking = status === 'Requested' || status === 'Quoted';
      return asking && mine && !mine.declined && (!mine.terms || mine.countered_price !== null) ? 'quote' : null;
    }
    case 'port':
      return isMoving(shipment) && nextStage(shipment)?.location === me.place ? 'scanIn' : null;
    case 'delivery':
      return isOut(shipment) ? 'deliver' : null;
    case 'consignee':
      return null; // never signs or pays (ADR 0022)
  }
}

/** The page where each thing is done, after the shipment's own address. */
export const TODO_PAGE: Record<Todo, string> = {
  quotesIn: '', quote: '/quote', book: '/book', confirm: '/confirm', scanIn: '/scan-in', deliver: '/deliver',
};

export type PartState = 'paid' | 'releasing' | 'held' | 'unpaid';

export interface Share {
  /** The place whose scan-in pays it, or null for the part paid on delivery. */
  place: string | null;
  pct: number;
  amount: bigint;
  /** Everything paid once this is. */
  reached: bigint;
}
export interface PaymentPart extends Omit<Share, 'reached'> {
  state: PartState;
}

/** How a price is paid: at each stage, then the rest on delivery. */
export function sharesOf(price: bigint, schedule: { location: string; pct: number }[]): Share[] {
  const stages = [
    ...schedule.map(({ location, pct }) => ({ place: location as string | null, pct })),
    { place: null, pct: 100 - schedule.reduce((sum, { pct }) => sum + pct, 0) },
  ];
  // Rounded on the running total, as the contract does it (release_milestone).
  let pcts = 0;
  let before = 0n;
  return stages.map(({ place, pct }) => {
    pcts += pct;
    const reached = (price * BigInt(pcts)) / 100n;
    const amount = reached - before;
    before = reached;
    return { place, pct, amount, reached };
  });
}

/** What the next scan-in or the delivery pays. */
export const nextPayment = ({ price, schedule }: Terms) => {
  const paid = schedule.filter((stage) => stage.paid).length;
  return sharesOf(price, schedule)[paid]?.amount ?? 0n;
};

/** The agreed price as it's paid, stage by stage. A stage is paid only once that is final. */
export function paymentParts({ agreed, money, settled_money: settled, status }: ShipmentSummary): PaymentPart[] {
  if (!agreed) return [];
  return sharesOf(agreed.price, agreed.schedule).flatMap(({ place, pct, amount, reached }, index) => {
    // The schedule says a stage itself was paid: a dispute's settlement can pay the forwarder too.
    const paid = agreed.schedule[index]?.paid ?? status === 'Released';
    const state: PartState = paid
      ? ((settled?.paid ?? 0n) >= reached ? 'paid' : 'releasing')
      : (money?.held === 0n ? 'unpaid' : 'held');
    return amount > 0n ? [{ place, pct, amount, state }] : [];
  });
}

const BPS = 10_000n; // hundredths of a percent
const least = (a: bigint, b: bigint) => (a < b ? a : b);
const most = (a: bigint, b: bigint) => (a > b ? a : b);

/** GajuFreight's fee, as the escrow works it out (fee_due). */
export const feeOn = (price: bigint, { fee_bps, min_fee, cap_bps }: FeeTerms) =>
  least(most((price * BigInt(fee_bps)) / BPS, min_fee), (price * BigInt(cap_bps)) / BPS);

/** What the forwarder pays to confirm: the fee, or a larger stake, of which the rest is held. */
export const stakeOn = (price: bigint, terms: FeeTerms) =>
  most(feeOn(price, terms), (price * BigInt(terms.bond_bps)) / BPS);

/** Why the fee is what it is, so it's never just called "1%". */
export function feeReason(
  { amount, rate_bps, minimum }: NonNullable<ToSign['platform_fee']>, price: bigint,
): { id: MessageId; pct: number } {
  if (amount === (price * BigInt(rate_bps)) / BPS) return { id: 'fee.rate', pct: rate_bps / 100 };
  if (amount === minimum) return { id: 'fee.minimum', pct: rate_bps / 100 };
  return { id: 'fee.cap', pct: Number((amount * BPS + price / 2n) / price) / 100 };
}

/** The last block the forwarder can confirm in (confirm_by), once booked. */
export const confirmBy = ({ timeline }: Shipment, { confirm_window: window }: FeeTerms) => {
  const booked = timeline.findLast(({ event }) => event === 'Booked');
  return booked ? booked.height + window : null;
};

/** How many whole days sooner than asked an offer delivers. */
export const daysEarly = ({ deadline }: Terms, { deliver_by }: Consignment) =>
  deliver_by === null ? 0 : Math.floor(((deliver_by - deadline) * BLOCK_MS) / 86_400_000);

export interface Stop {
  place: string;
  reached: boolean;
  now: boolean;
  time: number | null;
}

/** The places on the way, how far the goods have got, and where they are now. */
export function route({ consignment, agreed, timeline, status }: Shipment): Stop[] {
  const stages = agreed?.schedule.map(({ location }) => location) ?? [];
  const places = [...new Set([consignment.origin, ...stages, consignment.destination])];
  const arrived = new Map<string, number>();
  for (const { event, details, time } of timeline) {
    if (event !== 'CheckpointAdded') continue;
    if (details.kind === 'ScanIn' && details.location) arrived.set(details.location, time);
    if (details.kind === 'Delivery') arrived.set(consignment.destination, time);
  }
  const delivered = status === 'Released' || status === 'Delivered';
  const last = places.findLastIndex((place) => arrived.has(place));
  return places.map((place, index) => ({
    place,
    reached: index <= last,
    now: !delivered && index === Math.max(last, 0),
    time: arrived.get(place) ?? null,
  }));
}
