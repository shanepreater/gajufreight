import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useShipments } from '../api/client.ts';
import type { ShipmentSummary } from '../api/schemas.ts';
import { Badge, type IconName, Loading, OutOfDate, Problem, Tile, type Tone } from '../ui/basics.tsx';
import { useCast } from '../ui/company.tsx';
import { EventText } from '../ui/event.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { TODO_PAGE, type Todo, isMine, maySee, openOffers, packageCount, statusShown, todo } from '../ui/shipment.ts';
import { RouteText } from '../ui/terms.tsx';
import { Deliveries } from './deliveries.tsx';

const TODO_LOOK: Record<Todo, { icon: IconName; tone?: Tone }> = {
  confirm: { icon: 'clock', tone: 'warn' },
  book: { icon: 'lock' },
  quotesIn: { icon: 'file', tone: 'info' },
  quote: { icon: 'file', tone: 'info' },
  scanIn: { icon: 'crane', tone: 'info' },
  deliver: { icon: 'door', tone: 'info' },
};

/** What the amount beside it means, for the ones that show one. */
const AMOUNT: Partial<Record<Todo, MessageId>> = {
  quotesIn: 'todo.quotesIn.amount',
  book: 'todo.book.amount',
  confirm: 'todo.confirm.amount',
};

const lowest = (offers: ShipmentSummary['offers']) =>
  offers.flatMap(({ terms }) => terms?.price ?? []).reduce<bigint | undefined>(
    (least, each) => (least === undefined || each < least ? each : least), undefined);

export const MyShipments = () => (useCast().me.role === 'consignee' ? <Deliveries /> : <CompanyShipments />);

function CompanyShipments() {
  const { me } = useCast();
  const { data, error, refetch, dataUpdatedAt } = useShipments();
  const format = useFormat();
  const text = useText();
  const retry = () => void refetch();
  const mine = data?.shipments.filter((shipment) => isMine(shipment, me)) ?? [];

  return (
    <>
      <PageHead title={text('shipments.title')}>
        {me.role === 'shipper' && mine.length > 0 && (
          <Link className="btn primary" to="/request-quotes"><T id="request.title" /></Link>
        )}
      </PageHead>
      {error && data && <OutOfDate since={format.time(dataUpdatedAt)} retry={retry} />}
      {error && !data && <Problem error={error} retry={retry} />}
      {!data && !error && <Loading id="loading.shipments" />}
      {data && data.read_to < data.height && (
        <p className="alert info" role="status"><T id="shipments.catchingUp" /></p>
      )}
      {data && (mine.length > 0
        ? <><Queue shipments={mine} height={data.height} /><All shipments={mine} /></>
        : <Empty />)}
    </>
  );
}

function Empty() {
  const { me } = useCast();
  return (
    <div className="card empty">
      <Tile name="box" />
      <h2 className="m-0"><T id="shipments.empty.title" /></h2>
      <p><T id={`shipments.empty.${me.role}`} /></p>
      {me.role === 'shipper' && (
        <Link className="btn primary mt-2" to="/request-quotes"><T id="request.title" /></Link>
      )}
    </div>
  );
}

const Route = ({ shipment: { consignment } }: { shipment: ShipmentSummary }) =>
  <RouteText from={consignment.origin} to={consignment.destination} />;

function Queue({ shipments, height }: { shipments: ShipmentSummary[]; height: number }) {
  const { me, nameOf } = useCast();
  const { gaju, number } = useFormat();
  const waiting = shipments.flatMap((shipment) => {
    const next = todo(shipment, me, height);
    return next ? [{ shipment, next }] : [];
  });
  if (waiting.length === 0) return null;
  return (
    <>
      <h2><T id="queue.title" values={{ count: number(waiting.length) }} /></h2>
      <ul className="queue card p-0">
        {waiting.map(({ shipment, next }) => {
          const offers = openOffers(shipment, height);
          const amount = AMOUNT[next];
          // Only the shipper compares quotes: a forwarder is never shown a rival's.
          const price = next === 'quotesIn' ? lowest(offers) : shipment.agreed?.price;
          return (
            <li key={shipment.id}>
              <Tile name={TODO_LOOK[next].icon} tone={TODO_LOOK[next].tone} />
              <div>
                <small><T id="shipment.ref" values={{ code: shipment.code, route: <Route shipment={shipment} /> }} /></small><br />
                <strong>
                  <T id={`todo.${next}.title`} values={{
                    count: offers.length,
                    forwarder: nameOf(shipment.forwarder ?? ''),
                    shipper: nameOf(shipment.shipper),
                  }} />
                </strong>
                <p className="muted text-sm">
                  <T id={`todo.${next}.text`} values={{
                    shipper: nameOf(shipment.shipper),
                    packages: packageCount(shipment.consignment),
                  }} />
                </p>
              </div>
              <span className="amount">
                {amount && price !== undefined && (
                  <>{gaju(price)} <small className="block"><T id={amount} /></small></>
                )}
              </span>
              <Link className="btn" to={`/shipments/${shipment.id}${TODO_PAGE[next]}`}><T id={`todo.${next}.action`} /></Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Cell({ label, children }: { label: MessageId; children: ReactNode }) {
  const text = useText();
  return <td data-label={text(label)}><div>{children}</div></td>;
}

const COLUMNS = ['column.shipment', 'column.route', 'column.status', 'column.held', 'column.latest'] as const;

function All({ shipments }: { shipments: ShipmentSummary[] }) {
  const { me } = useCast();
  const { gaju, dateTime } = useFormat();
  const holding = shipments.filter(({ money }) => money && money.held > 0n);
  const held = holding.reduce((sum, { money }) => sum + (money?.held ?? 0n), 0n);
  return (
    <>
      <div className="page-head mt-8 mb-0">
        <h2 className="m-0"><T id="shipments.all" /></h2>
        {holding.length > 0 && me.role === 'shipper' && (
          <p className="muted m-0">
            <T id="shipments.held" values={{ amount: gaju(held), count: holding.length }} />
          </p>
        )}
      </div>
      <div className="card">
        <div className="table-wrap">
          <table className="table-rows">
            <thead>
              <tr>{COLUMNS.map((id) => <th key={id} scope="col"><T id={id} /></th>)}</tr>
            </thead>
            <tbody>
              {shipments.map((shipment) => {
                const { id, code, consignment, money, latest } = shipment;
                const status = statusShown(shipment);
                return (
                  <tr key={id}>
                    <Cell label="column.shipment">
                      <strong><Link to={`/shipments/${id}`}>{code}</Link></strong><br />
                      <T id="shipment.packages" values={{ count: packageCount(consignment) }} />
                    </Cell>
                    <Cell label="column.route"><Route shipment={shipment} /></Cell>
                    <Cell label="column.status"><Badge tone={status.tone}><T id={status.id} /></Badge></Cell>
                    <Cell label="column.held">
                      {money ? (
                        <>
                          <strong>{gaju(money.held)}</strong><br />
                          <small><T id="money.of" values={{ amount: gaju(money.price) }} /></small>
                        </>
                      ) : <T id="money.none" />}
                    </Cell>
                    <Cell label="column.latest">
                      {latest && maySee(latest, me) && (
                        <>
                          <EventText entry={latest} shipment={shipment} /><br />
                          <small>{dateTime(latest.time)}</small>
                        </>
                      )}
                    </Cell>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
