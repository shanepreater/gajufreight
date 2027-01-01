import type { ReactNode } from 'react';
import { Fact } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { RouteText } from '../ui/terms.tsx';
import { AT_PORT, HELD, LEFT_ORIGIN, PAID, ROUTE } from './example.ts';
import { E, Go, Money, Notice, type Screen, Soon } from './parts.tsx';

const DEADLINE = new Date(2026, 10, 30, 9).getTime();
const CLAIMED = new Date(2026, 11, 1, 10, 40).getTime();
const DEADLINE_BLOCK = 1_219_640;

function Claim({ children }: { children: ReactNode }) {
  const { dateTime, deadline, gaju, number } = useFormat();
  const text = useText();
  return (
    <div className="grid items-start lg:grid-cols-[1.6fr_1fr]">
      <section className="card">
        <h2><T id="refund.know" /></h2>
        <dl className="facts">
          <Fact label="labels.route"><RouteText from={ROUTE.from} to={ROUTE.to} /></Fact>
          <Fact label="refund.lastSeen"><T id="event.ScanIn" values={{ place: text(`place.${ROUTE.by}`) }} /> <small>{dateTime(AT_PORT)}</small></Fact>
          <Fact label="terms.deliverBy">
            <T id="terms.about" values={{ time: deadline(DEADLINE) }} /> <small><T id="terms.block" values={{ height: number(DEADLINE_BLOCK) }} /></small>
          </Fact>
          <Fact label="refund.delivered"><T id="refund.delivered.no" /></Fact>
        </dl>
      </section>
      <section className="card stack">
        <div><h2 className="muted m-0 text-sm"><T id="refund.amount" /></h2><p className="figure">{gaju(HELD)}</p></div>
        <p className="m-0"><E id="refund.amount.text" values={{ paid: gaju(PAID) }} /></p>
        {children}
      </section>
    </div>
  );
}

function Ready() {
  const { gaju } = useFormat();
  return (
    <>
      <Notice tone="warn" icon="clock" title="refund.ready.title"><E id="refund.ready.text" /></Notice>
      <Claim>
        <p className="irreversible"><E id="refund.closes" /></p>
        <Soon id="refund.take" values={{ held: gaju(HELD) }} look="primary block" />
        <p className="muted text-sm"><E id="refund.wait" /></p>
      </Claim>
    </>
  );
}

const Early = () => (
  <Claim>
    <Soon id="refund.early.opens" look="block" />
    <p className="muted text-sm"><T id="refund.early.instead" /></p>
    <Go to="dispute/raise" id="dispute.raise" />
  </Claim>
);

const split = (held: MessageId, icon: 'lock' | 'back') =>
  [{ label: 'payment.paid', icon: 'check', amount: PAID }, { label: held, icon, amount: HELD }] as const;

function Done() {
  const { dateTime, gaju } = useFormat();
  const text = useText();
  const history = [
    { time: CLAIMED, what: <E id="event.RefundPaid" values={{ amount: gaju(HELD) }} /> },
    { time: DEADLINE, what: <T id="refund.passed" /> },
    { time: AT_PORT, what: <T id="event.ScanIn" values={{ place: text(`place.${ROUTE.by}`) }} /> },
    { time: LEFT_ORIGIN, what: <T id="event.ScanIn" values={{ place: text(`place.${ROUTE.from}`) }} /> },
  ];
  return (
    <>
      <Notice tone="success" icon="check" title="refund.done.title" values={{ held: gaju(HELD) }}><T id="refund.done.text" /></Notice>
      <Money parts={[...split('refund.returned', 'back')]} />
      <section className="card">
        <h2><T id="timeline.title" /></h2>
        <ol className="timeline">
          {history.map(({ time, what }) => <li key={time}><strong>{what}</strong><span className="when">{dateTime(time)}</span></li>)}
        </ol>
      </section>
    </>
  );
}

function Late() {
  const { gaju } = useFormat();
  return (
    <Notice tone="info" icon="door" title="refund.late.title"><E id="refund.late.text" values={{ held: gaju(HELD) }} /></Notice>
  );
}

function Forwarder() {
  const { gaju } = useFormat();
  return (
    <>
      <Notice tone="warn" icon="alert" title="refund.forwarder.title" values={{ held: gaju(HELD) }}><E id="refund.forwarder.text" /></Notice>
      <Money parts={[...split('payment.held', 'lock')]}><T id="payment.heldBy" /></Money>
    </>
  );
}

const PAST = { tone: 'warn', id: 'refund.ready' } as const;
const LEAD = { lead: 'soon.shipment' } as const;

/** The shipper's right once the deadline passes. It never happens by itself. */
export const REFUND: Screen = {
  title: 'refund.title',
  about: 'refund.about',
  icon: 'back',
  parts: {
    ready: { name: 'refund.ready', title: 'refund.title', ...LEAD, badge: PAST, Body: Ready },
    early: { name: 'refund.early', title: 'refund.title', ...LEAD, badge: { tone: 'custody', id: 'status.InTransit' }, Body: Early },
    done: { name: 'status.Refunded', ...LEAD, Body: Done },
    late: { name: 'refund.late', title: 'refund.title', ...LEAD, badge: { tone: 'final', id: 'status.Released' }, Body: Late },
    forwarder: { name: 'refund.forwarder', title: 'status.InTransit', ...LEAD, badge: PAST, Body: Forwarder },
  },
};
