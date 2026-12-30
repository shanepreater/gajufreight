/** What a shipment's facts mean on screen. No wording here: only which message to use. */
import type { Consignment, ShipmentSummary, Shipment, Status } from '../api/schemas.ts';
import type { BadgeTone } from './basics.tsx';
import type { Player } from './company.tsx';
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

/** "Paid out" waits for the money to be final. Until then it's still being released. */
export function statusShown({ status, final }: ShipmentSummary): { id: MessageId; tone: BadgeTone } {
  if (status === 'Released' && !final) return { id: 'status.Releasing', tone: 'pending' };
  return { id: `status.${status}`, tone: STATUS_TONE[status] };
}

export const packageCount = ({ units }: Consignment) =>
  units.reduce((sum, { count }) => sum + count, 0);

/** The shipments this company has a part in. */
export function isMine(shipment: ShipmentSummary, { wallet, role }: Player): boolean {
  if (role === 'shipper') return shipment.shipper === wallet;
  if (role === 'forwarder') {
    return shipment.forwarder
      ? shipment.forwarder === wallet
      : shipment.offers.some(({ forwarder }) => forwarder === wallet);
  }
  return shipment.escrow !== null && (shipment.agreed?.attestors.includes(wallet) ?? false);
}

export const openOffers = ({ offers }: ShipmentSummary, height: number) =>
  offers.filter(({ terms, declined, valid_until }) => terms && !declined && (valid_until ?? 0) >= height);

export type Todo = 'quotesIn' | 'book' | 'quote' | 'confirm' | 'scanIn' | 'deliver';

/** What this company has to do next on a shipment, if anything. */
export function todo(shipment: ShipmentSummary, me: Player, height: number): Todo | null {
  if (!isMine(shipment, me)) return null;
  const { status, agreed } = shipment;
  const moving = status === 'Funded' || status === 'InTransit';
  const next = agreed?.schedule.find(({ paid }) => !paid);
  switch (me.role) {
    case 'shipper':
      if (status === 'Agreed') return 'book';
      return status === 'Quoted' && openOffers(shipment, height).length > 0 ? 'quotesIn' : null;
    case 'forwarder': {
      if (status === 'Unconfirmed') return 'confirm';
      const mine = shipment.offers.find(({ forwarder }) => forwarder === me.wallet);
      const asking = status === 'Requested' || status === 'Quoted';
      return asking && mine && !mine.terms && !mine.declined ? 'quote' : null;
    }
    case 'port':
      return moving && next?.location === me.place ? 'scanIn' : null;
    case 'delivery':
      return moving && !next ? 'deliver' : null;
  }
}

export type PartState = 'paid' | 'releasing' | 'held' | 'unpaid';
export interface PaymentPart {
  /** The place whose scan-in pays it, or null for the part paid on delivery. */
  place: string | null;
  pct: number;
  amount: bigint;
  state: PartState;
}

/** The price as it's paid, stage by stage. A stage is paid only once that is final. */
export function paymentParts({ agreed, money, settled_money: settled }: ShipmentSummary): PaymentPart[] {
  if (!agreed) return [];
  const stages = [
    ...agreed.schedule.map(({ location, pct }) => ({ place: location as string | null, pct })),
    { place: null, pct: 100 - agreed.schedule.reduce((sum, { pct }) => sum + pct, 0) },
  ];
  // Rounded on the running total, as the contract does it (release_milestone).
  let pcts = 0;
  let before = 0n;
  const all = stages.map((stage) => {
    pcts += stage.pct;
    const reached = (agreed.price * BigInt(pcts)) / 100n;
    const amount = reached - before;
    before = reached;
    return { ...stage, amount };
  });
  let reached = 0n;
  return all.filter(({ amount }) => amount > 0n).map((part) => {
    reached += part.amount;
    const state: PartState =
      (settled?.paid ?? 0n) >= reached ? 'paid'
        : (money?.paid ?? 0n) >= reached ? 'releasing'
          : money && money.held === 0n ? 'unpaid' : 'held';
    return { ...part, state };
  });
}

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
