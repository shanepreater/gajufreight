import { useParams } from 'react-router';
import { useGoods, useShipment, useShipments } from '../api/client.ts';
import type { Shipment, Status } from '../api/schemas.ts';
import { Badge, type BadgeTone, Fact, Icon, Loading, OutOfDate, Problem } from '../ui/basics.tsx';
import { placeId, useCast } from '../ui/company.tsx';
import { EventText, isRepeat } from '../ui/event.tsx';
import { shortAddress, timeOfHeight, useFormat } from '../ui/format.ts';
import { T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { type PartState, packageCount, paymentParts, isMine, maySee, route, statusShown } from '../ui/shipment.ts';

export function ShipmentPage() {
  const { id = '' } = useParams();
  const { data: shipment, error, refetch, dataUpdatedAt } = useShipment(id);
  const { me, nameOf } = useCast();
  const format = useFormat();
  const text = useText();
  const retry = () => void refetch();
  if (!shipment) {
    return (
      <>
        <PageHead title={text('shipment.title')} back />
        {error ? <Problem error={error} retry={retry} /> : <Loading id="loading.shipment" />}
      </>
    );
  }
  // As the list does: another company's shipment isn't shown here, though the chain is public (HLD §6.8).
  if (!isMine(shipment, me)) {
    return (
      <>
        <PageHead title={shipment.code} back />
        <p className="alert info"><T id="shipment.notYours" values={{ company: me.name }} /></p>
      </>
    );
  }
  const status = statusShown(shipment);
  return (
    <>
      <PageHead title={shipment.code} back
        badge={<Badge tone={status.tone}><T id={status.id} /></Badge>}
        lead={<T id="shipment.lead" values={{
          count: packageCount(shipment.consignment), shipper: nameOf(shipment.shipper),
        }} />} />
      {error && <OutOfDate since={format.time(dataUpdatedAt)} retry={retry} />}
      <Where shipment={shipment} />
      {shipment.agreed ? <Payment shipment={shipment} /> : <Quotes shipment={shipment} />}
      <div className="grid items-start lg:grid-cols-[1.6fr_1fr]">
        <Timeline shipment={shipment} />
        <div className="stack">
          <Packages id={shipment.id} />
          <TermsCard shipment={shipment} />
        </div>
      </div>
    </>
  );
}

/** Ended without a delivery, so there's nowhere next. */
const STOPPED = new Set<Status>(['Withdrawn', 'Refunded', 'Resolved']);

function Where({ shipment }: { shipment: Shipment }) {
  const text = useText();
  const { date } = useFormat();
  const stops = route(shipment);
  const place = (code: string) => text(placeId(code), { code });
  const at = stops.find(({ now }) => now);
  const next = at && !STOPPED.has(shipment.status) ? stops[stops.indexOf(at) + 1] : undefined;
  return (
    <section className="card" aria-labelledby="where">
      <h2 id="where">
        {!at ? <T id="where.delivered" values={{ place: place(shipment.consignment.destination) }} />
          : at.reached ? <T id="where.at" values={{ place: place(at.place) }} />
            : <T id="where.notStarted" />}
      </h2>
      {next && <p className="muted"><T id="where.next" values={{ place: place(next.place) }} /></p>}
      <ol className="route mt-4" aria-label={text('where.route')}>
        {stops.map(({ place: code, reached, now, time }) => (
          <li key={code} className={now ? 'now' : ''} aria-current={now ? 'step' : undefined}>
            <b className="node"><Icon name={reached && !now ? 'check' : code === shipment.consignment.destination ? 'door' : 'crane'} /></b>
            <strong>{place(code)}</strong>
            {time !== null && <span>{date(time)}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

const PART: Record<PartState, { row: string; tone: BadgeTone }> = {
  paid: { row: 'paid', tone: 'final' },
  releasing: { row: 'releasing', tone: 'pending' },
  held: { row: '', tone: 'money' },
  unpaid: { row: 'refunded', tone: '' },
};

const Op = ({ sign }: { sign: string }) => <div className="op" aria-hidden="true">{sign}</div>;

function Payment({ shipment }: { shipment: Shipment }) {
  const { gaju, number } = useFormat();
  const text = useText();
  const { money, settled_money: settled, agreed } = shipment;
  const paid = settled?.paid ?? 0n;
  const elsewhere = settled ? settled.refunded + settled.arbiters : 0n;
  // Out of the contract, but not final yet.
  const releasing = money ? money.price - money.held - paid - elsewhere : 0n;
  return (
    <section className="card" aria-labelledby="payment">
      <div className="row spread mb-3">
        <h2 className="m-0" id="payment"><T id="payment.title" /></h2>
        {money && <span className="muted text-sm"><Icon name="shield" /> <T id="payment.heldBy" /></span>}
      </div>
      <dl className="sums">
        {money && (
          <>
            <div><dt><Icon name="check" /> <T id="payment.paid" /></dt><dd>{gaju(paid)}</dd></div>
            <Op sign={'+'} />
            {releasing > 0n && (
              <>
                <div><dt><Icon name="clock" /> <T id="payment.releasing" /></dt><dd>{gaju(releasing)}</dd></div>
                <Op sign={'+'} />
              </>
            )}
            {elsewhere > 0n && (
              <>
                <div><dt><T id="payment.elsewhere" /></dt><dd>{gaju(elsewhere)}</dd></div>
                <Op sign={'+'} />
              </>
            )}
            <div><dt><Icon name="lock" /> <T id="payment.held" /></dt><dd>{gaju(money.held)}</dd></div>
            <Op sign={'='} />
          </>
        )}
        {agreed && <div className="total"><dt><T id="payment.price" /></dt><dd>{gaju(agreed.price)}</dd></div>}
      </dl>
      {!money && <p className="muted"><T id="payment.notBooked" /></p>}
      <ol className="payments" aria-label={text('payment.schedule')}>
        {paymentParts(shipment).map(({ place, pct, amount, state }) => (
          <li key={place ?? 'delivery'} className={PART[state].row} style={{ flexGrow: pct }}>
            <b>{place
              ? <T id="payment.stage" values={{ place: text(placeId(place), { code: place }) }} />
              : <T id="payment.onDelivery" />}</b>
            <span className="amount mr-1">{gaju(amount)}</span>
            <span className="muted"><T id="payment.share" values={{ pct: number(pct) }} /></span><br />
            {money && <Badge tone={PART[state].tone}><T id={`payment.state.${state}`} /></Badge>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Quotes({ shipment }: { shipment: Shipment }) {
  const { me, nameOf } = useCast();
  const { gaju, date } = useFormat();
  const height = useShipments().data?.height;
  // A forwarder's app shows it only its own quote (HLD §6.8), though all are public on-chain.
  const shown = shipment.offers.filter(({ forwarder }) => me.role === 'shipper' || forwarder === me.wallet);
  return (
    <section className="card" aria-labelledby="quotes">
      <h2 id="quotes"><T id="quotes.title" /></h2>
      <ul className="scan-list">
        {shown.map(({ forwarder, terms, declined, valid_until: until }) => (
          <li key={forwarder}>
            <Icon name="truck" />
            <span className="grow">
              <strong>{nameOf(forwarder)}</strong><br />
              <small>
                {declined ? <T id="quotes.declined" />
                  : !terms || until === null || height === undefined ? <T id="quotes.waiting" />
                    : until < height ? <T id="quotes.expired" />
                      : <T id="quotes.validUntil" values={{ date: date(timeOfHeight(until, height)) }} />}
              </small>
            </span>
            {terms && !declined && <strong className="amount">{gaju(terms.price)}</strong>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Timeline({ shipment }: { shipment: Shipment }) {
  const { me, nameOf } = useCast();
  const { dateTime, number } = useFormat();
  const shown = shipment.timeline.filter((entry) => !isRepeat(entry) && maySee(entry, me)).reverse();
  return (
    <section className="card" aria-labelledby="timeline">
      <h2 id="timeline"><T id="timeline.title" /></h2>
      <ol className="timeline">
        {shown.map((entry) => (
          <li key={shipment.timeline.indexOf(entry)} className={entry.final ? '' : 'now'}>
            <div className="row">
              <strong><EventText entry={entry} shipment={shipment} /></strong>
              <Badge tone={entry.final ? 'final' : 'pending'}>
                <T id={entry.final ? 'timeline.final' : 'timeline.pending'} />
              </Badge>
            </div>
            <span className="when">
              <T id="timeline.when" values={{ time: dateTime(entry.time), who: nameOf(entry.caller) }} />
            </span>
            <details className="tx">
              <summary><T id="timeline.tx" /> <span className="mono">{shortAddress(entry.tx_hash)}</span></summary>
              <dl className="facts">
                <Fact label="timeline.block">{number(entry.height)}</Fact>
                <Fact label="timeline.signedBy">{nameOf(entry.caller)} <span className="mono">{entry.caller}</span></Fact>
                <Fact label="timeline.hash"><span className="mono">{entry.tx_hash}</span></Fact>
              </dl>
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Packages({ id }: { id: string }) {
  const { data: goods } = useGoods(id);
  if (!goods) return null; // requested somewhere else, so only its hash is known here
  return (
    <section className="card" aria-labelledby="packages">
      <h2 id="packages"><T id="packages.title" /></h2>
      <ul className="scan-list">
        {goods.packages.map((each) => (
          <li key={each.id}>
            <Icon name="box" />
            <span className="grow"><strong className="mono">{each.id}</strong><br />{each.contents}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm"><T id="packages.deliverTo" values={{ address: goods.deliver_to }} /></p>
    </section>
  );
}

function TermsCard({ shipment }: { shipment: Shipment }) {
  const { nameOf } = useCast();
  const { deadline, number, list } = useFormat();
  const height = useShipments().data?.height;
  const { agreed, consignment, dispute } = shipment;
  const by = agreed?.deadline ?? consignment.deliver_by;
  return (
    <section className="card" aria-labelledby="terms">
      <h2 id="terms"><T id={agreed ? 'terms.agreed' : 'terms.asked'} /></h2>
      <dl className="facts">
        <Fact label="terms.from">{nameOf(shipment.shipper)}</Fact>
        {shipment.forwarder && <Fact label="terms.forwarder">{nameOf(shipment.forwarder)}</Fact>}
        <Fact label="terms.incoterm">{consignment.incoterm}</Fact>
        {by !== null && height !== undefined && (
          <Fact label="terms.deliverBy">
            <T id="terms.about" values={{ time: deadline(timeOfHeight(by, height)) }} />
            <small><T id="terms.block" values={{ height: number(by) }} /></small>
          </Fact>
        )}
        {agreed && <Fact label="terms.confirmers">{list(agreed.attestors.map(nameOf))}</Fact>}
        <Fact label="terms.dispute">
          <T id="terms.disputeText" values={{
            quorum: number(dispute.quorum),
            panel: number(dispute.panel.length),
            pct: number(dispute.fallback),
          }} />
          <small>{list(dispute.panel.map(nameOf))}</small>
        </Fact>
      </dl>
    </section>
  );
}
