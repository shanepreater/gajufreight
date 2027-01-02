import type { ReactNode } from 'react';
import { Badge, Fact } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { T } from '../ui/language.tsx';
import { Cell } from '../ui/table.tsx';
import { PaidWhen } from '../ui/terms.tsx';
import { EXAMPLE, ROUTE, gajus } from './example.ts';
import { By, E, Field, Notice, type Screen, Soon } from './parts.tsx';

const ROUNDS = 3; // the platform's limit on counter-offers for each forwarder
const FIRST = gajus(3_200);
const SECOND = gajus(3_050);
const LAST = gajus(3_020);
// Each deadline's block is the one the designs give for its time.
const DELIVERY = { time: new Date(2026, 10, 28, 9).getTime(), block: 1_218_780 };
const SECOND_ENDS = { time: new Date(2026, 9, 30, 18).getTime(), block: 1_205_040 };
const LAST_ENDS = { time: new Date(2026, 9, 31, 12).getTime(), block: 1_205_400 };

/** The whole conversation, oldest first. `round` marks the shipper's counter-offers. */
const TALK: { amount: bigint; time: number; round?: number }[] = [
  { amount: FIRST, time: new Date(2026, 9, 27, 10, 12).getTime() },
  { amount: gajus(3_000), time: new Date(2026, 9, 27, 15, 40).getTime(), round: 1 },
  { amount: SECOND, time: new Date(2026, 9, 28, 9, 5).getTime() },
  { amount: gajus(3_000), time: new Date(2026, 9, 30, 10, 20).getTime(), round: 2 },
  { amount: gajus(3_030), time: new Date(2026, 9, 30, 11, 5).getTime() },
  { amount: gajus(3_010), time: new Date(2026, 9, 30, 11, 30).getTime(), round: 3 },
  { amount: LAST, time: new Date(2026, 9, 30, 12).getTime() },
];

function History({ upTo }: { upTo: number }) {
  const { dateTime, gaju, number } = useFormat();
  return (
    <section className="card" aria-labelledby="history">
      <h2 id="history"><T id="counter.history" /></h2>
      <ol className="timeline">
        {TALK.slice(0, upTo).reverse().map(({ amount, time, round }, index) => (
          <li key={time} className={index === 0 ? 'now' : ''}>
            <strong><E id={round ? 'event.Countered' : 'counter.quoted'} values={{ who: EXAMPLE.shipper, amount: gaju(amount) }} /></strong>
            <span className="when">{dateTime(time)}</span>
            {round && <p className="m-0 text-sm"><T id="counter.round" values={{ round: number(round), rounds: number(ROUNDS) }} /></p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

const Beside = ({ upTo, children }: { upTo: number; children: ReactNode }) => (
  <div className="grid items-start lg:grid-cols-[1.4fr_1fr]"><div className="stack">{children}</div><History upTo={upTo} /></div>
);

const paidWhen = (price: bigint) => <PaidWhen terms={{ price, schedule: [{ location: ROUTE.by, pct: 20, paid: false }] }} />;

function Quote({ price, until }: { price: bigint; until: typeof DELIVERY }) {
  const { gaju, list } = useFormat();
  return (
    <section className="card stack">
      <h2><T id="counter.latest" /></h2>
      <p className="figure">{gaju(price)}</p>
      <dl className="facts">
        <Fact label="terms.paidWhen">{paidWhen(price)}</Fact>
        <Fact label="terms.deliverBy"><By {...DELIVERY} /></Fact>
        <Fact label="terms.confirmers">{list([EXAMPLE.port, EXAMPLE.company])}</Fact>
        <Fact label="terms.validUntil"><By {...until} /></Fact>
      </dl>
      <Soon id="quotes.accept" values={{ price: gaju(price) }} look="primary" />
    </section>
  );
}

function Ask() {
  const { gaju, number } = useFormat();
  return (
    <Beside upTo={3}>
      <Quote price={SECOND} until={SECOND_ENDS} />
      <section className="card stack">
        <h2><T id="counter.different" /></h2>
        <Field label="counter.target" hint="counter.target.hint" value={number(3_000)} />
        <Field label="counter.note" hint="counter.note.hint" value="Could you meet 3,000?" rows={2} />
        <p className="muted text-sm"><E id="counter.wait" values={{ price: gaju(SECOND) }} /></p>
        <Soon id="counter.send" />
      </section>
    </Beside>
  );
}

function Waiting() {
  const { gaju } = useFormat();
  return (
    <Beside upTo={4}>
      <Notice tone="info" icon="clock" title="counter.waiting.title" values={{ amount: gaju(gajus(3_000)) }}>
        <E id="counter.waiting.text" />
      </Notice>
      <div><Soon id="counter.withdraw" look="danger" /></div>
    </Beside>
  );
}

const Final = () => (
  <Beside upTo={TALK.length}>
    <Notice tone="warn" icon="alert" title="counter.final.title"><E id="counter.final.text" /></Notice>
    <Quote price={LAST} until={LAST_ENDS} />
  </Beside>
);

function Changed() {
  const { gaju } = useFormat();
  const mark = <> <Badge tone="warn"><T id="counter.changed.mark" /></Badge></>;
  const rows = [
    { id: 'counter.changed.price', saw: gaju(FIRST), now: gaju(SECOND), changed: true },
    { id: 'terms.paidWhen', saw: paidWhen(FIRST), now: paidWhen(SECOND), changed: true },
    { id: 'terms.deliverBy', saw: <By {...DELIVERY} />, now: <By {...DELIVERY} />, changed: false },
  ] as const;
  return (
    <>
      <Notice tone="warn" icon="alert" title="counter.changed.title"><T id="counter.changed.text" /></Notice>
      <section className="card stack">
        <div className="table-wrap">
          <table className="table-rows">
            <thead>
              <tr>{(['what', 'saw', 'now'] as const).map((id) => <th key={id} scope="col"><T id={`counter.changed.${id}`} /></th>)}</tr>
            </thead>
            <tbody>
              {rows.map(({ id, saw, now, changed }) => (
                <tr key={id}>
                  <Cell label="counter.changed.what"><strong><T id={id} /></strong></Cell>
                  <Cell label="counter.changed.saw">{saw}</Cell>
                  <Cell label="counter.changed.now">{now}{changed && mark}</Cell>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div><Soon id="quotes.accept" values={{ price: gaju(SECOND) }} look="primary" /></div>
      </section>
    </>
  );
}

function Answer() {
  const { gaju, number } = useFormat();
  return (
    <Beside upTo={2}>
      <section className="card stack">
        <dl className="sums">
          <div><dt><T id="counter.answer.yours" /></dt><dd>{gaju(FIRST)}</dd></div>
          <div><dt><T id="counter.answer.theirs" /></dt><dd>{gaju(gajus(3_000))}</dd></div>
        </dl>
        <Field label="counter.answer.price" hint="counter.answer.hint" value={number(3_050)} />
        <div className="row">
          <Soon id="counter.answer.send" look="primary" />
          <Soon id="counter.answer.other" />
          <Soon id="counter.answer.decline" look="danger" />
        </div>
      </section>
    </Beside>
  );
}

/** Only the shipper counters, and only the forwarder quotes, in turn (ADR 0015). */
export const COUNTER: Screen = {
  title: 'counter.title',
  about: 'counter.about',
  icon: 'coin',
  parts: {
    ask: { name: 'counter.ask', title: 'counter.ask.title', badge: { tone: '', id: 'counter.left' }, Body: Ask },
    waiting: { name: 'counter.waiting', title: 'counter.ask.title', badge: { tone: 'pending', id: 'counter.waiting' }, Body: Waiting },
    answer: { name: 'counter.answer', title: 'counter.answer.title', Body: Answer },
    changed: { name: 'counter.changed', title: 'counter.ask.title', Body: Changed },
    final: { name: 'counter.final', title: 'counter.ask.title', badge: { tone: 'warn', id: 'counter.final' }, Body: Final },
  },
};
