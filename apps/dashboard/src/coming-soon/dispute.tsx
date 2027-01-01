import type { ReactNode } from 'react';
import { Badge, Fact, Icon } from '../ui/basics.tsx';
import { BLOCK_MS, useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { Cell } from '../ui/table.tsx';
import { PaidWhen, RouteText } from '../ui/terms.tsx';
import { AT_PORT, EXAMPLE, HELD, LEFT_ORIGIN, PACKAGES, PAID, ROUTE, gajus } from './example.ts';
import { E, Go, Money, Notice, type Screen, Soon } from './parts.tsx';
import { settle } from './settlement.ts';

const ARBITERS = ['Oresund Arbitration', 'Harbour Claims Board', 'Delft Cargo Assessors'] as const;
/** What they vote for the forwarder, in the same order. */
const VOTES = [80, 67, 67] as const;
const MINE = 1;
const DEPOSIT = gajus(18); // 2% of what's locked, which is also the arbiters' fee
const HALF = 50;
const PROBLEM = '“Pallet 2, the kitchenware, never arrived.”';

const DELIVERED = new Date(2026, 9, 30, 10, 42).getTime();
const RAISE_BY = new Date(2026, 10, 2, 16, 20).getTime();
const DECIDE_BY = new Date(2026, 10, 3, 14, 5).getTime();
const DECIDE_BLOCK = 1_206_882;
const WINDOW = 3 * 24 * 3_600_000 / BLOCK_MS;
const BLOCKS_LEFT = 2.5 * 24 * 3_600_000 / BLOCK_MS;

/** The figures its messages use. */
function useFigures() {
  const { gaju, percent } = useFormat();
  return {
    held: gaju(HELD), paid: gaju(PAID), fee: gaju(DEPOSIT), deposit: gaju(DEPOSIT), half: percent(HALF),
    split: (pct: number) => ({ theirs: percent(pct), yours: percent(100 - pct), share: percent(pct) }),
  };
}

const Beside = ({ main, children }: { main: ReactNode; children: ReactNode }) => (
  <div className="grid items-start lg:grid-cols-[1.6fr_1fr]"><div className="stack">{main}</div><div className="stack">{children}</div></div>
);

function WentWrong() {
  const { dateTime, number } = useFormat();
  const text = useText();
  const total = number(PACKAGES.length);
  const evidence = [
    { icon: 'check', time: LEFT_ORIGIN, id: 'dispute.evidence.scanned', here: 3, place: text(`place.${ROUTE.from}`) },
    { icon: 'alert', time: AT_PORT, id: 'dispute.evidence.scanned', here: 2, place: text(`place.${ROUTE.by}`) },
    { icon: 'alert', time: DELIVERED, id: 'dispute.evidence.delivered', here: 2, place: '' },
    { icon: 'file', time: DELIVERED, id: 'dispute.evidence.photos', here: 2, place: '' },
  ] as const;
  return (
    <section className="card" aria-labelledby="wrong">
      <h2 id="wrong"><T id="dispute.wrong" /></h2>
      <blockquote className="m-0"><p>{PROBLEM}</p></blockquote>
      <p className="muted text-sm"><E id="dispute.wrong.who" /></p>
      <h3><T id="dispute.evidence" /></h3>
      <ul className="scan-list">
        {evidence.map(({ icon, time, id, here, place }) => (
          <li key={id + place}>
            <Icon name={icon} />
            <span className="grow">
              <strong><T id={id} values={{ here: number(here), total, place }} /></strong><br />
              <small>{dateTime(time)}</small> <Badge tone="ok"><T id="dispute.evidence.match" /></Badge>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const Locked = () => (
  <Money parts={[{ label: 'payment.paid', icon: 'check', amount: PAID }, { label: 'payment.held', icon: 'lock', amount: HELD }]}>
    <T id="payment.heldBy" />
  </Money>
);

function Deposit() {
  const { deposit } = useFigures();
  return (
    <section className="card stack">
      <div><h2 className="muted m-0 text-sm"><T id="dispute.deposit" /></h2><p className="figure">{deposit}</p></div>
      <p className="m-0"><E id="dispute.deposit.text" /></p>
      <Soon id="dispute.raise" look="danger" />
    </section>
  );
}

type Vote = 'voted' | 'notYet' | 'never' | number;

/** The arbiters in order, with how each voted where this viewer may see it. */
function Panel({ votes, you, children }: { votes: readonly [Vote, Vote, Vote]; you?: boolean; children?: ReactNode }) {
  const { split } = useFigures();
  return (
    <section className="card" aria-labelledby="panel">
      <h2 id="panel"><T id="dispute.panel" /></h2>
      <p><T id="dispute.panel.rule" /></p>
      <ul className="scan-list">
        {ARBITERS.map((name, index) => {
          const vote = votes[index] ?? 'notYet';
          return (
            <li key={name}>
              <Icon name="scales" />
              <span className="grow">
                <strong>{you && index === MINE ? <T id="dispute.panel.you" values={{ name }} /> : name}</strong><br />
                <small>{typeof vote === 'number' ? <E id="dispute.panel.chose" values={split(vote)} /> : <T id={`dispute.panel.${vote}`} />}</small>
              </span>
            </li>
          );
        })}
      </ul>
      {children && <p className="muted mt-3 mb-0 text-sm">{children}</p>}
    </section>
  );
}

/** Nothing happens by itself when the time is up: someone signs for the split fixed at booking. */
function TimeLeft() {
  const { deadline, duration, number } = useFormat();
  const { half } = useFigures();
  return (
    <section className="card">
      <h2><T id="dispute.left" values={{ time: duration(BLOCKS_LEFT) }} /></h2>
      <p><T id="dispute.left.text" values={{ time: deadline(DECIDE_BY), height: number(DECIDE_BLOCK), half }} /></p>
    </section>
  );
}

/** Everything that went in, and where each part of it goes. */
function Payout({ title, pct, votes, children }: { title: MessageId; pct: number; votes: number; children: ReactNode }) {
  const { gaju, percent } = useFormat();
  const { deposit, held } = useFigures();
  const { pool, forwarder, shipper, eachVote, fee } = settle(HELD, DEPOSIT, pct, votes);
  const shipperWon = 100 - pct >= 50;
  const why = (share: number, withDeposit: boolean) =>
    <T id={withDeposit ? 'dispute.why.withDeposit' : 'dispute.why.share'} values={{ share: percent(share), pool: gaju(pool), deposit }} />;
  const rows = [
    { key: 'forwarder', who: EXAMPLE.forwarder, why: why(pct, !shipperWon), gets: forwarder },
    { key: 'shipper', who: EXAMPLE.shipper, why: why(100 - pct, shipperWon), gets: shipper },
    { key: 'arbiters', who: <T id="dispute.arbiters" values={{ count: votes }} />, why: <T id="dispute.why.votes" values={{ each: gaju(eachVote) }} />, gets: fee },
    { key: 'total', who: <T id="dispute.total" />, why: <T id="dispute.why.total" values={{ held, deposit }} />, gets: forwarder + shipper + fee },
  ];
  return (
    <section className="card" aria-labelledby="payout">
      <h2 id="payout"><T id={title} /></h2>
      <div className="table-wrap">
        <table className="table-rows">
          <thead><tr>{(['who', 'why', 'gets'] as const).map((id) => <th key={id} scope="col"><T id={`dispute.column.${id}`} /></th>)}</tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <Cell label="dispute.column.who"><strong>{row.who}</strong></Cell>
                <Cell label="dispute.column.why">{row.why}</Cell>
                <Cell label="dispute.column.gets"><strong className="amount">{gaju(row.gets)}</strong></Cell>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted mt-3 mb-0 text-sm">{children}</p>
    </section>
  );
}

function Raise() {
  const { duration } = useFormat();
  const { held, paid, fee, half } = useFigures();
  const facts = ['does', 'who', 'paid', 'fee'] as const;
  return (
    <Beside main={
      <section className="card">
        <dl className="facts">
          {facts.map((id) => (
            <Fact key={id} label={`dispute.raise.${id}`}><E id={`dispute.raise.${id}.text`} values={{ held, paid, fee, half, time: duration(WINDOW) }} /></Fact>
          ))}
        </dl>
      </section>
    }><Deposit /></Beside>
  );
}

function Flagged() {
  const { deadline } = useFormat();
  const { held } = useFigures();
  return (
    <>
      <Notice tone="warn" icon="alert" title="dispute.flagged.title" values={{ time: deadline(RAISE_BY) }}>
        <E id="dispute.flagged.text" values={{ held }} />
      </Notice>
      <Beside main={<WentWrong />}><Deposit /><Locked /></Beside>
    </>
  );
}

const Deciding = () => (
  <>
    <Notice tone="info" icon="scales" title="dispute.deciding.title"><T id="dispute.deciding.text" /></Notice>
    <Beside main={<><WentWrong /><Locked /></>}><TimeLeft /><Panel votes={['voted', 'notYet', 'notYet']} /></Beside>
  </>
);

function CastVote() {
  const { gaju, number, percent } = useFormat();
  const { fee, split } = useFigures();
  const text = useText();
  const pct = VOTES[MINE];
  // The arbiters' fee is taken whoever votes, and the deposit is settled apart.
  const pool = HELD - DEPOSIT;
  const forwarder = (pool * BigInt(pct)) / 100n;
  const sides = [
    { name: EXAMPLE.forwarder, share: pct, amount: forwarder },
    { name: EXAMPLE.shipper, share: 100 - pct, amount: pool - forwarder },
  ];
  return (
    <Beside main={
      <>
        <WentWrong />
        <section className="card">
          <h2><T id="dispute.vote.agreed" /></h2>
          <dl className="facts">
            <Fact label="payment.price">{gaju(PAID + HELD)}</Fact>
            <Fact label="terms.paidWhen"><PaidWhen terms={{ price: PAID + HELD, schedule: [
              { location: ROUTE.from, pct: 20, paid: true }, { location: ROUTE.by, pct: 50, paid: true },
            ] }} /></Fact>
            <Fact label="labels.route"><RouteText from={ROUTE.from} to={ROUTE.to} /></Fact>
            <Fact label="packages.title">{number(PACKAGES.length)}</Fact>
          </dl>
        </section>
      </>
    }>
      <section className="card stack">
        <h2><T id="dispute.vote.how" /></h2>
        <div>
          <label htmlFor="split"><E id="dispute.vote.share" /></label>
          <input id="split" type="range" min={0} max={100} defaultValue={pct}
            aria-valuetext={text('dispute.panel.chose', { ...EXAMPLE, ...split(pct) })} />
        </div>
        <div className="row gap-x-6">
          {sides.map(({ name, share, amount }) => (
            <div key={name}><small><T id="dispute.vote.each" values={{ name, share: percent(share) }} /></small><p className="figure">{gaju(amount)}</p></div>
          ))}
        </div>
        <p className="muted text-sm"><T id="dispute.vote.fee" values={{ fee }} /></p>
        <p className="irreversible"><T id="dispute.vote.final" /></p>
        <Soon id="dispute.vote.sign" values={{ share: percent(pct) }} look="primary block" />
      </section>
      <Panel votes={['voted', 'notYet', 'notYet']} you><T id="dispute.panel.hidden" /></Panel>
      <TimeLeft />
    </Beside>
  );
}

const Voted = () => (
  <>
    <Notice tone="info" icon="clock" title="dispute.voted.title" action={<Go to="dispute/vote" id="dispute.voted.change" />}>
      <T id="dispute.voted.text" />
    </Notice>
    <Beside main={<WentWrong />}><Panel votes={[VOTES[0], VOTES[1], 'notYet']} you /><TimeLeft /></Beside>
  </>
);

function Ruled() {
  const { split } = useFigures();
  const pct = VOTES[MINE];
  return (
    <>
      <Notice tone="success" icon="scales" title="dispute.ruled.title" values={split(pct)}><T id="dispute.ruled.text" /></Notice>
      <Beside main={
        <>
          <Payout title="dispute.ruled.how" pct={pct} votes={VOTES.length}><E id="dispute.ruled.deposit" values={split(pct)} /></Payout>
          <WentWrong />
        </>
      }><Panel votes={VOTES} /></Beside>
    </>
  );
}

function Deadlock() {
  const { half } = useFigures();
  return (
    <>
      <Notice tone="warn" icon="clock" title="dispute.deadlock.title"
        action={<Soon id="dispute.deadlock.apply" values={{ half }} look="primary" />}>
        <T id="dispute.deadlock.text" />
      </Notice>
      <Beside main={<Payout title="dispute.deadlock.pays" pct={HALF} votes={2}><T id="dispute.deadlock.noVotes" /></Payout>}>
        <Panel votes={[VOTES[0], VOTES[1], 'never']} />
      </Beside>
    </>
  );
}

function Lapsed() {
  const { held } = useFigures();
  return (
    <>
      <Notice tone="warn" icon="clock" title="dispute.lapsed.title" action={<Soon id="dispute.lapsed.close" look="primary" />}>
        <T id="dispute.lapsed.text" />
      </Notice>
      <Beside main={<WentWrong />}>
        <section className="card">
          <h2><T id="dispute.lapsed.next" /></h2>
          <p><E id="dispute.lapsed.release" values={{ held }} /></p>
          <p><T id="dispute.lapsed.once" /></p>
        </section>
        <Locked />
      </Beside>
    </>
  );
}

const LEAD = { lead: 'soon.shipment' } as const;
const CASE = { title: 'dispute.vote.title', ...LEAD } as const;

/** From a problem to the payout (ADR 0022). The customer never signs or pays. */
export const DISPUTE: Screen = {
  title: 'dispute.title',
  about: 'dispute.about',
  icon: 'scales',
  parts: {
    raise: { name: 'dispute.raise', lead: 'dispute.raise.lead', Body: Raise },
    reported: { name: 'dispute.flagged', ...LEAD, badge: { tone: 'warn', id: 'status.DisputeFlagged' }, Body: Flagged },
    deciding: { name: 'dispute.deciding', ...LEAD, badge: { tone: 'warn', id: 'status.Disputed' }, Body: Deciding },
    vote: { name: 'dispute.vote', ...CASE, badge: { tone: 'pending', id: 'dispute.vote.needed' }, Body: CastVote },
    voted: { name: 'dispute.voted', ...CASE, badge: { tone: 'ok', id: 'dispute.panel.voted' }, Body: Voted },
    settled: { name: 'dispute.ruled', ...LEAD, badge: { tone: 'final', id: 'status.Resolved' }, Body: Ruled },
    'no-decision': { name: 'dispute.deadlock', ...LEAD, badge: { tone: 'warn', id: 'status.Disputed' }, Body: Deadlock },
    'not-raised': { name: 'dispute.lapsed', ...LEAD, badge: { tone: 'warn', id: 'status.DisputeFlagged' }, Body: Lapsed },
  },
};
