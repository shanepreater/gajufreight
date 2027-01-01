import type { ReactNode } from 'react';
import { Badge, type BadgeTone, Fact, Icon, Op } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { Cell } from '../ui/table.tsx';
import { RouteText } from '../ui/terms.tsx';
import { EXAMPLE, ROUTE, gajus } from './example.ts';
import { E, Field, Go, Notice, type Screen, Soon } from './parts.tsx';
import { COLLECT, CONFIRM_BY, DELIVERED, DELIVER_BY, FEE, FIRST_QUOTE, FUND_BY, LEGS_COST, PAYMENTS, PRICE, positions } from './trip.ts';

const SEA = 'Tauwhare Lines';
const ROAD = 'Peelland Transport';
const KEEP = PRICE - LEGS_COST[0] - LEGS_COST[1] - FEE;

const Beside = ({ main, children }: { main: ReactNode; children: ReactNode }) => (
  <div className="grid items-start lg:grid-cols-[1.6fr_1fr]"><div className="stack">{main}</div><div className="stack">{children}</div></div>
);

function Legs({ second }: { second: { tone: BadgeTone; id: MessageId; action: ReactNode } }) {
  const { gaju } = useFormat();
  const text = useText();
  const legs = [
    { from: ROUTE.from, to: ROUTE.by, icon: 'ship', carrier: SEA, who: EXAMPLE.company, tone: 'custody', id: 'legs.moving', action: null },
    { from: ROUTE.by, to: ROUTE.to, icon: 'truck', carrier: EXAMPLE.company, who: EXAMPLE.forwarder, ...second },
  ] as const;
  return (
    <section className="card">
      <ul className="scan-list">
        {legs.map(({ from, to, icon, carrier, who, tone, id, action }, index) => (
          <li key={from} className="flex-wrap">
            <Icon name={icon} />
            <span className="grow basis-56">
              <small>{text('legs.number', { number: index + 1 })}</small> <Badge tone={tone}><T id={id} /></Badge><br />
              <strong><RouteText from={from} to={to} /></strong><br />
              <small><T id="legs.confirmedBy" values={{ carrier, who }} /></small>
            </span>
            <strong className="amount">{gaju(LEGS_COST[index] ?? 0n)}</strong>
            {action}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Margin() {
  const { gaju, percent } = useFormat();
  return (
    <section className="card">
      <h2><T id="legs.margin" /></h2>
      <dl className="sums">
        <div><dt><T id="legs.margin.price" /></dt><dd>{gaju(PRICE)}</dd></div>
        <Op sign={'−'} />
        <div><dt><T id="legs.margin.carriers" /></dt><dd>{gaju(LEGS_COST[0] + LEGS_COST[1])}</dd></div>
        <Op sign={'−'} />
        <div><dt><T id="legs.margin.fee" /></dt><dd>{gaju(FEE)}</dd></div>
        <Op sign={'='} />
        <div className="total"><dt><T id="legs.margin.keep" values={{ percent: percent(Number((KEEP * 10_000n) / PRICE) / 100) }} /></dt><dd>{gaju(KEEP)}</dd></div>
      </dl>
      <p className="muted mt-3 mb-0 text-sm"><T id="legs.margin.private" /></p>
    </section>
  );
}

function CashFlow() {
  const { date, gaju } = useFormat();
  const text = useText();
  const after = positions();
  const worst = after.reduce((low, each) => (each < low ? each : low), 0n);
  const label = (what: (typeof PAYMENTS)[number]['what']) => {
    if (what === 'confirm') return <T id="legs.cash.confirm" />;
    if (what === 'delivery') return <T id="event.Delivery" />;
    if (typeof what === 'number') return <T id="legs.cash.lock" values={{ number: what }} />;
    return <T id="event.ScanIn" values={{ place: text(`place.${what}`) }} />;
  };
  return (
    <section className="card" aria-labelledby="cash">
      <h2 id="cash"><T id="legs.cash" /></h2>
      <p><T id="legs.cash.worst" values={{ worst: gaju(-worst), keep: gaju(KEEP) }} /></p>
      <div className="table-wrap">
        <table className="table-rows">
          <thead><tr>{(['when', 'what', 'change', 'position'] as const).map((id) => <th key={id} scope="col"><T id={`legs.cash.${id}`} /></th>)}</tr></thead>
          <tbody>
            {PAYMENTS.map(({ on, what, change }, index) => (
              <tr key={what}>
                <Cell label="legs.cash.when">{date(on)}</Cell>
                <Cell label="legs.cash.what">{label(what)}</Cell>
                <Cell label="legs.cash.change"><span className="amount">{gaju(change)}</span></Cell>
                <Cell label="legs.cash.position"><strong className="amount">{gaju(after[index] ?? 0n)}</strong></Cell>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Board() {
  const { date, gaju } = useFormat();
  return (
    <>
      <Notice tone="warn" icon="clock" title="legs.fund.title" values={{ date: date(FUND_BY) }}><E id="legs.fund.text" /></Notice>
      <Legs second={{ tone: 'warn', id: 'legs.notFunded', action: <Soon id="legs.fund" values={{ amount: gaju(LEGS_COST[1]) }} look="primary" /> }} />
      <Margin />
      <CashFlow />
    </>
  );
}

function Add() {
  const { date, gaju } = useFormat();
  const text = useText();
  return (
    <Beside main={
      <section className="card stack">
        <div className="grid">
          <Field label="legs.add.from" value={text(`place.${ROUTE.by}`)} />
          <Field label="legs.add.to" value={text(`place.${ROUTE.to}`)} />
          <Field label="legs.add.collect" value={date(COLLECT)} />
          <Field label="terms.deliverBy" value={date(DELIVER_BY)} />
        </div>
        <fieldset>
          <legend><T id="legs.add.who" /></legend>
          {[EXAMPLE.company, ROAD].map((name) => (
            <label key={name} className="choice"><input type="checkbox" defaultChecked /> {name} <Badge tone="ok"><T id="team.state.owner" /></Badge></label>
          ))}
        </fieldset>
        <Field label="legs.add.confirm" hint="legs.add.confirm.hint"
          options={['legs.add.confirm.you', 'legs.add.confirm.next', 'legs.add.confirm.other']} />
        <Soon id="charges.review" look="primary" />
      </section>
    }>
      <section className="card">
        <h2><T id="legs.spend" /></h2>
        <dl className="facts">
          <Fact label="payment.price">{gaju(PRICE)}</Fact>
          <Fact label="legs.spend.leg">{gaju(LEGS_COST[0])}</Fact>
          <Fact label="legs.spend.left"><strong>{gaju(PRICE - LEGS_COST[0])}</strong></Fact>
        </dl>
        <p className="muted text-sm"><T id="legs.spend.limit" /></p>
      </section>
    </Beside>
  );
}

function Quotes() {
  const { gaju } = useFormat();
  return (
    <section className="card">
      <ul className="scan-list">
        {[{ name: EXAMPLE.company, price: FIRST_QUOTE }, { name: ROAD, price: gajus(455) }].map(({ name, price }) => (
          <li key={name} className="flex-wrap">
            <Icon name="truck" />
            <span className="grow basis-56">
              <strong>{name}</strong> <Badge tone="ok"><T id="team.state.owner" /></Badge><br />
              <T id="terms.paid.delivery" values={{ amount: gaju(price) }} />
            </span>
            <span className="row"><Soon id="quotes.accept" values={{ price: gaju(price) }} look="primary" /><Go to="counter/ask" id="counter.ask" /></span>
          </li>
        ))}
      </ul>
      <p className="muted mt-3 mb-0 text-sm"><T id="legs.quotes.all" /></p>
    </section>
  );
}

function Waiting() {
  const { deadline, gaju } = useFormat();
  return (
    <Notice tone="info" icon="clock" title="legs.waiting.title" values={{ time: deadline(CONFIRM_BY) }} action={<Soon id="legs.cancel" look="danger" />}>
      <E id="legs.waiting.text" values={{ leg: gaju(LEGS_COST[1]) }} />
    </Notice>
  );
}

function Delivered() {
  const { dateTime, gaju } = useFormat();
  const leg = gaju(LEGS_COST[1]);
  return (
    <>
      <Notice tone="info" icon="truck" title="legs.delivered.title"><T id="legs.delivered.text" /></Notice>
      <section className="card stack">
        <h2><T id="legs.delivered.proof" /></h2>
        <dl className="facts">
          <Fact label="job.deliver">{dateTime(DELIVERED)}</Fact>
          <Fact label="packages.title"><T id="sign.packages" values={{ here: 3, total: 3 }} /></Fact>
          <Fact label="legs.delivered.code"><Badge tone="ok"><T id="legs.delivered.matched" /></Badge></Fact>
        </dl>
        <p className="irreversible"><E id="legs.delivered.final" values={{ leg }} /></p>
        <div><Soon id="legs.delivered.pay" values={{ leg }} look="primary" /></div>
      </section>
    </>
  );
}

function Ended() {
  const { gaju } = useFormat();
  const leg = gaju(LEGS_COST[1]);
  return (
    <>
      <Notice tone="warn" icon="alert" title="legs.ended.title" action={<Soon id="legs.ended.free" values={{ leg }} look="primary" />}>
        <T id="legs.ended.text" values={{ leg }} />
      </Notice>
      <Legs second={{ tone: '', id: 'legs.ended.badge', action: <Go to="legs/add" id="legs.add" /> }} />
    </>
  );
}

const LEAD = { lead: 'legs.lead' } as const;

/** Each leg is its own contract, paid with the forwarder's own money (ADR 0010, 0018). */
export const LEGS: Screen = {
  title: 'legs.title',
  about: 'legs.about',
  icon: 'truck',
  parts: {
    board: { name: 'legs.board', title: 'legs.title', ...LEAD, action: <Go to="legs/add" id="legs.add" />, Body: Board },
    add: { name: 'legs.add', lead: 'legs.add.lead', Body: Add },
    quotes: { name: 'legs.quotes', title: 'legs.quotes.title', ...LEAD, Body: Quotes },
    waiting: { name: 'legs.waiting', ...LEAD, Body: Waiting },
    delivered: { name: 'legs.delivered', ...LEAD, width: 'form', Body: Delivered },
    ended: { name: 'legs.ended', ...LEAD, Body: Ended },
  },
};
