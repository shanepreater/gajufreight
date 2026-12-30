import type { ShipmentSummary, TimelineEntry } from '../api/schemas.ts';
import { placeId, useCast } from './company.tsx';
import { useFormat } from './format.ts';
import { type MessageId, T, knownMessage, useText } from './language.tsx';

/** Already told by the event beside them, so the timeline leaves them out. */
export const isRepeat = ({ event, details }: TimelineEntry) =>
  event === 'EscrowBooked' || event === 'FeePaid' ||
  (event === 'StatusChanged' && details.status !== 'Released');

const messageFor = ({ event, details, final }: TimelineEntry): MessageId => {
  if (event === 'StatusChanged') {
    if (details.status !== 'Released') return 'event.StatusChanged';
    return final ? 'event.Released' : 'event.Releasing';
  }
  if (event === 'MilestonePaid') return final ? 'event.MilestonePaid' : 'event.MilestoneReleasing';
  if (event === 'CheckpointAdded') return knownMessage(`event.${details.kind}`, 'event.Milestone');
  return knownMessage(`event.${event}`, 'event.other');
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
      forwarder: nameOf(details.invitee ?? shipment.forwarder ?? caller),
      place: details.location ? text(placeId(details.location), { code: details.location }) : '',
      amount: amount && /^\d+$/.test(amount) ? gaju(BigInt(amount)) : '',
      price: shipment.money ? gaju(shipment.money.price) : '',
    }} />
  );
}
