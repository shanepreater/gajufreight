import type { ShipmentSummary, TimelineEntry } from '../api/schemas.ts';
import { placeId, useCast } from './company.tsx';
import { useFormat } from './format.ts';
import { type MessageId, T, knownMessage, useText } from './language.tsx';

/** Changes of status with an event of their own beside them. */
const TOLD = new Set(['Funded', 'Delivered', 'Refunded']);

/** Already told by the event beside them, so the timeline leaves them out. */
export const isRepeat = ({ event, details }: TimelineEntry) =>
  event === 'EscrowBooked' || event === 'FeePaid' || (event === 'StatusChanged' && TOLD.has(details.status ?? ''));

/** Money that moved in a block that isn't final yet: its words say it's still on its way. */
const PENDING: Record<string, MessageId> = {
  Booked: 'event.Booking',
  EscrowBooked: 'event.Booking',
  Confirmed: 'event.Confirming',
  FeePaid: 'event.Confirming',
  Cancelled: 'event.Cancelling',
  MilestonePaid: 'event.MilestoneReleasing',
  RefundPaid: 'event.Refunding',
};

const messageFor = ({ event, details, final }: TimelineEntry): MessageId => {
  if (event === 'StatusChanged') {
    if (details.status !== 'Released') return knownMessage(`status.${details.status}`, 'event.StatusChanged');
    return final ? 'event.Released' : 'event.Releasing';
  }
  if (event === 'CheckpointAdded') return knownMessage(`event.${details.kind}`, 'event.Milestone');
  return (!final && PENDING[event]) || knownMessage(`event.${event}`, 'event.other');
};

/** One thing that happened, in words. */
export function EventText({ entry, shipment }: { entry: TimelineEntry; shipment: ShipmentSummary }) {
  const { nameOf } = useCast();
  const { gaju } = useFormat();
  const text = useText();
  const { details, caller } = entry;
  const amount = details.amount ?? details.price ?? details.fee;
  return (
    <T id={messageFor(entry)} values={{
      who: nameOf(caller),
      shipper: nameOf(shipment.shipper),
      forwarder: nameOf(details.invitee ?? shipment.forwarder ?? caller),
      place: details.location ? text(placeId(details.location), { code: details.location }) : '',
      amount: amount && /^\d+$/.test(amount) ? gaju(BigInt(amount)) : '',
      price: shipment.money ? gaju(shipment.money.price) : '',
    }} />
  );
}
