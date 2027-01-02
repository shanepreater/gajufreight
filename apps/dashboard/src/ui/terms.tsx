import type { Consignment, Dispute, ShipmentSummary, Terms } from '../api/schemas.ts';
import { useShipments } from '../api/client.ts';
import { Badge, Fact } from './basics.tsx';
import { placeId, useCast } from './company.tsx';
import { timeOfHeight, useFormat } from './format.ts';
import { T, useText } from './language.tsx';
import { packageCount, sharesOf } from './shipment.ts';

/** What's paid when, a line for each. A stage's place can be any text, so one we don't know is pointed out. */
export function PaidWhen({ terms: { price, schedule } }: { terms: Pick<Terms, 'price' | 'schedule'> }) {
  const { gaju } = useFormat();
  const text = useText();
  return sharesOf(price, schedule).filter(({ amount }) => amount > 0n).map(({ place, amount }) => {
    const id = place && placeId(place);
    return (
      <span className="block wrap-anywhere" key={place ?? 'delivery'}>
        <T id={!id ? 'terms.paid.delivery' : id === 'place.other' ? 'terms.paid.unknown' : 'terms.paid.stage'}
          values={{ amount: gaju(amount), place: id ? text(id, { code: place }) : '' }} />
      </span>
    );
  });
}

/** A block as a time. The block is what counts, so it's always beside it. */
export function BlockTime({ height }: { height: number }) {
  const now = useShipments().data?.height;
  const { deadline, number } = useFormat();
  return (
    <>
      {now !== undefined && <T id="terms.about" values={{ time: deadline(timeOfHeight(height, now)) }} />}{' '}
      <small><T id="terms.block" values={{ height: number(height) }} /></small>
    </>
  );
}

/** Who can release money. An offer can name any account, so one we don't know is pointed out. */
export function Confirmers({ wallets }: { wallets: string[] }) {
  const { companies, nameOf } = useCast();
  const { list } = useFormat();
  const strangers = wallets.some((wallet) => !companies.some((company) => company.wallet === wallet));
  return (
    <>
      {list(wallets.map(nameOf))}
      {strangers && <> <Badge tone="warn"><T id="terms.stranger" /></Badge></>}
    </>
  );
}

/** An offer can ask to change one arbiter, and accepting it agrees to that. */
export function Swap({ terms: { replace } }: { terms: Terms }) {
  const { nameOf } = useCast();
  if (!replace) return null;
  const [leaving, joining] = replace;
  return <Fact label="terms.arbiters"><T id="terms.swap" values={{ leaving: nameOf(leaving), joining: nameOf(joining) }} /></Fact>;
}

/** Who settles a dispute and in how long, and how long a delivery can be disputed. */
export function DisputeRules({ dispute }: { dispute: Dispute }) {
  const { nameOf } = useCast();
  const { duration, list, number } = useFormat();
  const { panel, quorum, window, fallback, challenge } = dispute;
  return (
    <>
      <T id="terms.disputeText" values={{
        quorum: number(quorum), panel: number(panel.length), pct: number(fallback), time: duration(window), blocks: number(window),
      }} />
      <small>{list(panel.map(nameOf))}</small>
      <span className="mt-1 block"><T id="terms.challenge" values={{ time: duration(challenge), blocks: number(challenge) }} /></span>
    </>
  );
}

export function LoadText({ units }: { units: Consignment['units'] }) {
  const { number } = useFormat();
  const [unit] = units;
  if (units.length !== 1 || !unit) return <T id="shipment.packages" values={{ count: packageCount({ units }) }} />;
  return (
    <T id="sign.load" values={{
      count: unit.count,
      size: [unit.length_mm, unit.width_mm, unit.height_mm].map((mm) => number(mm / 10)).join(' × '),
      weight: number(unit.weight_g / 1000),
    }} />
  );
}

export function RouteText({ from, to }: { from: string; to: string }) {
  const text = useText();
  return <T id="shipment.route" values={{ from: text(placeId(from), { code: from }), to: text(placeId(to), { code: to }) }} />;
}

/** A shipment's code and route, under a page's title. */
export const ShipmentRef = ({ shipment: { code, consignment } }: { shipment: ShipmentSummary }) =>
  <T id="shipment.ref" values={{ code, route: <RouteText from={consignment.origin} to={consignment.destination} /> }} />;
