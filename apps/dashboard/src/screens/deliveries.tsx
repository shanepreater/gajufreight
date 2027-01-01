import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, useGoods, useGoodsOf, useShipments } from '../api/client.ts';
import type { Goods, Shipment, ShipmentSummary, TimelineEntry } from '../api/schemas.ts';
import { Badge, type BadgeTone, Help, Icon, Loading, OutOfDate, Problem, Tile } from '../ui/basics.tsx';
import { placeId, type Player, useCast } from '../ui/company.tsx';
import { timeOfHeight, useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { isOut, packageCount } from '../ui/shipment.ts';
import { Packages } from './packages.tsx';

/*
 * What a customer sees: where it is, a code and whom to call. No prices, terms or chain details
 * (HLD §6.8), and nothing to sign (ADR 0022).
 */

/** The address is off the chain, so it's what says whose delivery it is. Sign-in replaces this. */
const isFor = (goods: Goods | undefined, { name }: Player) => goods?.deliver_to.startsWith(`${name}, `) ?? false;

function progress(shipment: ShipmentSummary): { id: MessageId; tone: BadgeTone } {
  if (isOut(shipment)) return { id: 'track.out', tone: 'custody' };
  switch (shipment.status) {
    case 'Delivered': case 'Released':
      return shipment.final ? { id: 'track.delivered', tone: 'final' } : { id: 'track.delivering', tone: 'pending' };
    case 'Refunded':
      return { id: 'track.stopped', tone: '' };
    case 'DisputeFlagged': case 'Disputed': case 'Resolved':
      return { id: 'track.problem', tone: 'warn' };
    case 'InTransit':
      return { id: 'track.onItsWay', tone: 'custody' };
    default:
      return { id: 'track.booked', tone: 'ok' };
  }
}

export function Deliveries() {
  const { me, nameOf } = useCast();
  const { data, error, refetch, dataUpdatedAt } = useShipments();
  const booked = data?.shipments.filter(({ escrow }) => escrow !== null) ?? [];
  const goods = useGoodsOf(booked.map(({ id }) => id));
  const format = useFormat();
  const text = useText();
  const retry = () => void refetch();
  const mine = booked.filter((_, index) => isFor(goods[index]?.data, me));
  // Goods asked for on another machine are never known here; anything else may work next time.
  const failed = goods.filter(({ error: why }) => why && !(why instanceof ApiError && why.code === 'UNKNOWN_DOCUMENT'));
  const isLoading = !data || (mine.length === 0 && goods.some(({ isPending }) => isPending));
  return (
    <>
      <PageHead title={text('track.title')} />
      {error && data && <OutOfDate text="stale.customer" since={format.time(dataUpdatedAt)} retry={retry} />}
      {failed[0]?.error && <Problem error={failed[0].error} retry={() => failed.forEach((each) => void each.refetch())} />}
      {error && !data ? <Problem error={error} retry={retry} /> : isLoading ? <Loading id="loading.shipments" /> : mine.length === 0 ? failed.length === 0 && (
        <div className="card empty">
          <Tile name="box" />
          <h2 className="m-0"><T id="track.empty.title" /></h2>
          <p><T id="shipments.empty.consignee" /></p>
        </div>
      ) : (
        <ul className="queue card p-0">
          {mine.map((shipment) => {
            const { id, tone } = progress(shipment);
            return (
              <li key={shipment.id}>
                <Tile name="door" tone="info" />
                <div>
                  <small>{shipment.code}</small><br />
                  <strong><T id="shipment.lead" values={{ count: packageCount(shipment.consignment), shipper: nameOf(shipment.shipper) }} /></strong>
                </div>
                <Badge tone={tone}><T id={id} /></Badge>
                <Link className="btn" to={`/shipments/${shipment.id}`}><T id="track.view" /></Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function Delivery({ shipment, notice }: { shipment: Shipment; notice: ReactNode }) {
  const { me, nameOf } = useCast();
  const { data: goods, error, refetch } = useGoods(shipment.id);
  const height = useShipments().data?.height;
  const { date } = useFormat();
  const text = useText();
  if (!goods && !error) return <><PageHead title={shipment.code} back /><Loading id="loading.shipment" /></>;
  if (!goods || shipment.escrow === null || !isFor(goods, me)) {
    return (
      <>
        <PageHead title={shipment.code} back />
        {goods ? <p className="alert info"><T id="shipment.notYours" values={{ company: me.name }} /></p>
          : error && <Problem error={error} retry={() => void refetch()} />}
      </>
    );
  }
  const { id, tone } = progress(shipment);
  const shipper = nameOf(shipment.shipper);
  const isWaiting = shipment.status === 'Unconfirmed' || shipment.status === 'Funded' || shipment.status === 'InTransit';
  const due = isWaiting && height !== undefined && shipment.agreed ? timeOfHeight(shipment.agreed.deadline, height) : null;
  return (
    <>
      <PageHead title={due === null ? text(id) : text('track.due', { date: date(due) })} back
        badge={due !== null && <Badge tone={tone}><T id={id} /></Badge>}
        lead={<T id="shipment.lead" values={{ count: packageCount(shipment.consignment), shipper }} />} />
      {notice}
      <div className="grid items-start lg:grid-cols-[1.4fr_1fr]">
        <div className="stack">
          {isOut(shipment) && goods.delivery_code && <Code code={goods.delivery_code} />}
          {isWaiting && !isOut(shipment) && <p className="alert info"><Icon name="lock" /> <T id="track.codeLater" /></p>}
          <Journey shipment={shipment} />
        </div>
        <div className="stack">
          <Packages id={shipment.id} />
          <section className="card" aria-labelledby="wrong">
            <h2 id="wrong"><T id="track.wrong" /></h2>
            <p><T id="track.wrong.text" values={{ shipper }} /></p>
          </section>
        </div>
      </div>
    </>
  );
}

/** Shown only once the last scan-in is done, so it isn't given away on the way. */
function Code({ code }: { code: string }) {
  return (
    <section className="card fill text-center" aria-labelledby="code">
      <h2 className="m-0 text-base" id="code">
        <T id="track.code" />
        <Help id="h-code" title="track.code"><p><T id="track.code.help" /></p><p><T id="track.code.keep" /></p></Help>
      </h2>
      <p className="mono my-2 text-5xl font-bold tracking-widest">{code.slice(0, 3)} {code.slice(3)}</p>
      <p className="m-0"><T id="track.code.give" /></p>
    </section>
  );
}

const STEP: Record<string, MessageId> = { Booked: 'track.booked', ScanIn: 'event.ScanIn', Delivery: 'event.Delivery' };
const stepOf = ({ event, details }: TimelineEntry) => STEP[event === 'CheckpointAdded' ? details.kind ?? '' : event];

function Journey({ shipment }: { shipment: Shipment }) {
  const { dateTime } = useFormat();
  const text = useText();
  // The forwarder can record a scan too, which pays nothing: only the agreed confirmers' count here.
  const counts = ({ event, caller }: TimelineEntry) => event !== 'CheckpointAdded' || shipment.agreed?.attestors.includes(caller);
  const done = shipment.timeline.flatMap((entry) => { const id = counts(entry) && stepOf(entry); return id ? [{ entry, id }] : []; }).reverse();
  return (
    <section className="card" aria-labelledby="journey">
      <h2 id="journey"><T id="timeline.title" /></h2>
      <ol className="timeline">
        {done.map(({ entry, id }) => (
          <li key={shipment.timeline.indexOf(entry)} className={entry.final ? '' : 'now'}>
            <strong><T id={id} values={{ place: text(placeId(entry.details.location ?? ''), { code: entry.details.location ?? '' }) }} /></strong>
            <span className="when">{dateTime(entry.time)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
