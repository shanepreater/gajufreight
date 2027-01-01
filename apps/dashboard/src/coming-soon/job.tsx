import { Fact } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { T, useText } from '../ui/language.tsx';
import { LoadText, RouteText } from '../ui/terms.tsx';
import { PACKAGES, ROUTE } from './example.ts';
import { E, Field, Go, Notice, type Screen, Soon } from './parts.tsx';
import { COLLECT, COLLECTED, CONFIRM_BY, DELIVER_BY, FIRST_QUOTE, LEGS_COST } from './trip.ts';

const AGREED = LEGS_COST[1];
const UNITS = [{ count: PACKAGES.length, length_mm: 1200, width_mm: 1000, height_mm: 1500, weight_g: 450_000 }];

function Facts() {
  const { dateTime } = useFormat();
  const text = useText();
  return (
    <dl className="facts">
      <Fact label="column.route"><RouteText from={ROUTE.by} to={ROUTE.to} /></Fact>
      <Fact label="job.collect">{dateTime(COLLECT)}</Fact>
      <Fact label="job.deliver"><T id="job.by" values={{ place: text(`place.${ROUTE.to}`), time: dateTime(DELIVER_BY) }} /></Fact>
      <Fact label="packages.title"><LoadText units={UNITS} /></Fact>
      <Fact label="job.paid"><E id="job.paid.when" /></Fact>
    </dl>
  );
}

function Quote() {
  const { number } = useFormat();
  return (
    <div className="card stack">
      <Facts />
      <Field label="quote.price" hint="job.price.hint" value={number(420)} />
      <Soon id="quote.send" look="primary block" />
      <Soon id="counter.answer.decline" look="block" />
    </div>
  );
}

function Countered() {
  const { gaju, number } = useFormat();
  return (
    <>
      <Notice tone="info" icon="coin" title="job.countered.title" values={{ leg: gaju(AGREED) }}>
        <T id="job.countered.text" values={{ quote: gaju(FIRST_QUOTE) }} />
      </Notice>
      <div className="card stack">
        <Field label="counter.answer.price" value={number(400)} />
        <Soon id="counter.answer.send" look="primary block" />
        <Soon id="counter.answer.decline" look="block" />
      </div>
    </>
  );
}

function Won() {
  const { gaju } = useFormat();
  return (
    <>
      <Notice tone="warn" icon="alert" title="job.won.title"><E id="job.won.text" values={{ leg: gaju(AGREED) }} /></Notice>
      <div className="card"><Facts /></div>
    </>
  );
}

function Confirm() {
  const { deadline, gaju } = useFormat();
  return (
    <div className="card stack">
      <p className="m-0"><strong><T id="job.confirm.badge" values={{ leg: gaju(AGREED) }} /></strong></p>
      <Facts />
      <dl className="facts">
        <Fact label="terms.confirmBy"><T id="terms.about" values={{ time: deadline(CONFIRM_BY) }} /></Fact>
        <Fact label="sign.confirm.amount"><T id="job.confirm.pay" /></Fact>
      </dl>
      <p className="irreversible"><E id="job.confirm.text" /></p>
      <Soon id="job.confirm" look="primary block" />
      <Soon id="job.confirm.no" look="block" />
    </div>
  );
}

function Moving() {
  const { dateTime, gaju } = useFormat();
  const text = useText();
  return (
    <div className="card stack">
      <dl className="facts">
        <Fact label="payment.held">{gaju(AGREED)}</Fact>
        <Fact label="job.collected">{dateTime(COLLECTED)}</Fact>
        <Fact label="job.deliver"><T id="job.by" values={{ place: text(`place.${ROUTE.to}`), time: dateTime(DELIVER_BY) }} /></Fact>
      </dl>
      <p className="muted text-sm"><E id="job.moving.deadline" /></p>
      <Soon id="job.moving.start" look="primary block" />
      <Soon id="job.moving.stop" look="block" />
    </div>
  );
}

function Done() {
  const { gaju } = useFormat();
  return (
    <>
      <Notice tone="success" icon="check" title="job.done.title" values={{ leg: gaju(AGREED) }}><E id="job.done.text" /></Notice>
      <section className="card stack"><h2><T id="job.done.extra" /></h2><div><Go to="charges/propose" id="charges.propose" /></div></section>
    </>
  );
}

const COMMON = { lead: 'job.lead', width: 'phone' } as const;

/** The carrier's side of a leg. Setting off before the money is locked is what costs them. */
export const JOB: Screen = {
  title: 'job.title',
  about: 'job.about',
  icon: 'ship',
  parts: {
    quote: { name: 'job.quote', ...COMMON, Body: Quote },
    countered: { name: 'job.countered', ...COMMON, Body: Countered },
    won: { name: 'job.won', ...COMMON, Body: Won },
    confirm: { name: 'job.confirm', ...COMMON, Body: Confirm },
    moving: { name: 'job.moving', ...COMMON, Body: Moving },
    paid: { name: 'job.done', ...COMMON, Body: Done },
  },
};
