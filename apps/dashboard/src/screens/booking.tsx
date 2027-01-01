import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useFees } from '../api/client.ts';
import type { FeeTerms, Shipment, Terms } from '../api/schemas.ts';
import { Badge, Fact, Icon, Loading, Problem, Refusal, Tile } from '../ui/basics.tsx';
import { useCast } from '../ui/company.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { confirmBy, feeOn, stakeOn } from '../ui/shipment.ts';
import { BlockTime, Confirmers, DisputeRules, LoadText, PaidWhen, ShipmentRef } from '../ui/terms.tsx';
import { GoodsFacts } from './goods.tsx';
import { FeeText } from './sign-facts.tsx';
import { useSend } from './sign-step.ts';

/** What was agreed, read-only: the only decision left is whether to sign. */
function Review({ shipment, terms, badge, title, children }: {
  shipment: Shipment; terms: Terms; badge?: ReactNode; title: string; children: ReactNode;
}) {
  const { gaju } = useFormat();
  const { consignment } = shipment;
  return (
    <>
      <PageHead title={title} back badge={badge} lead={<ShipmentRef shipment={shipment} />} />
      <div className="grid items-start lg:grid-cols-[1.6fr_1fr]">
        <div className="stack">
          <section className="card" aria-labelledby="agreed">
            <div className="row spread">
              <h2 className="m-0" id="agreed"><T id="book.agreed" /></h2>
              <Badge tone=""><T id="book.fixed" /></Badge>
            </div>
            <dl className="facts">
              <Fact label="payment.price"><strong>{gaju(terms.price)}</strong></Fact>
              <Fact label="terms.paidWhen"><PaidWhen terms={terms} /></Fact>
              <Fact label="terms.deliverBy"><BlockTime height={terms.deadline} /></Fact>
              <Fact label="terms.confirmers"><Confirmers wallets={terms.attestors} /></Fact>
              <Fact label="terms.dispute"><DisputeRules dispute={shipment.dispute} /></Fact>
            </dl>
            <p className="muted text-sm"><T id="book.fromQuote" /></p>
          </section>
          <section className="card" aria-labelledby="goods">
            <h2 id="goods"><T id="book.goods" /></h2>
            <dl className="facts">
              <Fact label="request.fact.load"><LoadText units={consignment.units} /></Fact>
              <GoodsFacts id={shipment.id} />
            </dl>
          </section>
        </div>
        <aside className="card stack lg:sticky lg:top-16" aria-label={title}>{children}</aside>
      </div>
    </>
  );
}

/** The shipper checks the terms, then locks the price. */
export function Book({ shipment, terms }: { shipment: Shipment; terms: Terms }) {
  const { nameOf } = useCast();
  const { gaju } = useFormat();
  const text = useText();
  const { send, sending, refusal } = useSend();
  const wallet = shipment.forwarder ?? '';
  const forwarder = nameOf(wallet);
  const steps: [MessageId, MessageId][] = [
    ['book.step.book', 'book.step.book.text'], ['book.step.confirm', 'book.step.confirm.text'], ['book.step.move', 'book.step.move.text'],
  ];
  return (
    <Review shipment={shipment} terms={terms} title={text('book.title', { forwarder })}>
      <div>
        <p className="muted m-0 text-sm font-semibold"><T id="sign.book.amount" /></p>
        <p className="figure">{gaju(terms.price)}</p>
      </div>
      <p className="m-0 text-sm"><T id="book.all" values={{ forwarder }} /></p>
      {refusal && <Refusal error={refusal} />}
      <button className="btn primary block" type="button" disabled={sending}
        onClick={() => void send({ kind: 'book', shipment, forwarder: wallet, terms })}>
        {sending ? <T id="sign.preparing" /> : <><Icon name="lock" /> <T id="book.send" values={{ price: gaju(terms.price) }} /></>}
      </button>
      <Link className="btn block" to={`/shipments/${shipment.id}`}><T id="book.notYet" /></Link>
      <h3><T id="book.next" /></h3>
      <ol className="timeline">
        {steps.map(([title, words], index) => (
          <li key={title} className={index === 0 ? 'now' : 'next'}>
            <strong><T id={title} values={{ forwarder }} /></strong>
            <span className="when"><T id={words} /></span>
          </li>
        ))}
      </ol>
    </Review>
  );
}

/** The forwarder commits to the job, paying the fee. */
export function Confirm({ shipment, terms, height }: { shipment: Shipment; terms: Terms; height: number }) {
  const text = useText();
  const fees = useFees(shipment.id);
  if (!fees.data) {
    return (
      <>
        <PageHead title={text('confirm.title')} back lead={<ShipmentRef shipment={shipment} />} />
        {fees.error ? <Problem error={fees.error} retry={() => void fees.refetch()} /> : <Loading id="loading.shipment" />}
      </>
    );
  }
  const until = confirmBy(shipment, fees.data) ?? 0;
  return until < height
    ? <TooLate shipment={shipment} until={until} />
    : <ConfirmReview shipment={shipment} terms={terms} fees={fees.data} until={until} />;
}

function ConfirmReview({ shipment, terms, fees, until }: { shipment: Shipment; terms: Terms; fees: FeeTerms; until: number }) {
  const { me } = useCast();
  const { gaju } = useFormat();
  const text = useText();
  const { send, sending, refusal } = useSend();
  const [fee, stake] = [feeOn(terms.price, fees), stakeOn(terms.price, fees)];
  return (
    <Review shipment={shipment} terms={terms} title={text('confirm.title')}
      badge={<Badge tone={shipment.final ? 'ok' : 'pending'}><T id={shipment.final ? 'confirm.locked' : 'confirm.locking'} values={{ price: gaju(terms.price) }} /></Badge>}>
      <div>
        <p className="muted m-0 text-sm font-semibold"><T id="sign.confirm.amount" /></p>
        <p className="figure">{gaju(stake)}</p>
        <p className="muted m-0 text-sm">
          <FeeText price={terms.price} fee={{ amount: fee, rate_bps: fees.fee_bps, minimum: fees.min_fee }} />
        </p>
      </div>
      <dl className="facts">
        <Fact label="sign.quote.amount"><T id="sign.confirm.inFull" values={{ price: gaju(terms.price) }} /></Fact>
        <Fact label="terms.confirmBy"><BlockTime height={until} /></Fact>
      </dl>
      <p className="irreversible m-0"><T id="confirm.notReturned" values={{ amount: gaju(fee) }} /></p>
      {refusal && <Refusal error={refusal} />}
      <button className="btn primary block" type="button" disabled={sending}
        onClick={() => void send({ kind: 'confirm', shipment, forwarder: me.wallet, terms, confirmBy: until, stake })}>
        {sending ? <T id="sign.preparing" /> : <T id="confirm.send" values={{ amount: gaju(stake) }} />}
      </button>
      <Link className="btn block" to={`/shipments/${shipment.id}`}><T id="book.notYet" /></Link>
    </Review>
  );
}

/** Nothing comes back by itself: one side has to cancel, which this app can't do yet (#217). */
function TooLate({ shipment, until }: { shipment: Shipment; until: number }) {
  const { nameOf } = useCast();
  const text = useText();
  return (
    <>
      <PageHead title={shipment.code} back badge={<Badge tone="warn"><T id="confirm.late.badge" /></Badge>} />
      <div className="card empty">
        <Tile name="clock" tone="warn" />
        <h2 className="m-0">{text('confirm.late.title')}</h2>
        <p><T id="confirm.late.text" values={{ shipper: nameOf(shipment.shipper) }} /></p>
        <p className="muted"><BlockTime height={until} /></p>
      </div>
    </>
  );
}
