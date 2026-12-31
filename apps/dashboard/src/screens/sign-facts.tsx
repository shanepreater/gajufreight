import type { ReactNode } from 'react';
import type { ToSign } from '../api/schemas.ts';
import { Fact } from '../ui/basics.tsx';
import { useCast } from '../ui/company.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T } from '../ui/language.tsx';
import { feeReason } from '../ui/shipment.ts';
import { BlockTime, Confirmers, DisputeRules, LoadText, PaidWhen, RouteText, Swap } from '../ui/terms.tsx';
import type { DealStep, Step } from './sign-step.ts';

/** What this signature agrees to. GajuDesk shows only raw data, so this is where it's checked. */
export function SignFacts({ step, request }: { step: Step; request: ToSign }) {
  const { roughGaju } = useFormat();
  return (
    <dl className="facts">
      {step.kind === 'request' ? <RequestFacts {...step} /> : <DealFacts step={step} request={request} />}
      <Fact label="sign.networkFee"><T id="sign.about" values={{ amount: roughGaju(request.network_fee) }} /></Fact>
    </dl>
  );
}

/** The amount that matters for this step, which isn't always one the signer pays. */
export function SignAmount({ step, request }: { step: Step; request: ToSign }) {
  const { gaju } = useFormat();
  const [label, amount]: [MessageId, ReactNode] =
    step.kind === 'request' ? ['sign.youPay', <T id="sign.noPayment" />]
      : step.kind === 'quote' || step.kind === 'accept' ? [`sign.${step.kind}.amount`, gaju(step.terms.price)]
        : [`sign.${step.kind}.amount`, gaju(request.amount)];
  return (
    <div className="card fill">
      <p className="muted m-0 text-sm font-semibold"><T id={label} /></p>
      <p className="figure">{amount}</p>
    </div>
  );
}

function RequestFacts({ body: { invited, consignment, dispute } }: Extract<Step, { kind: 'request' }>) {
  const { nameOf } = useCast();
  const { list } = useFormat();
  return (
    <>
      <Fact label="sign.goesTo">{list(invited.map(nameOf))}</Fact>
      <Fact label="request.fact.load"><LoadText units={consignment.units} /></Fact>
      <Fact label="request.fact.route">
        <RouteText from={consignment.origin} to={consignment.destination} /> <small>{consignment.incoterm}</small>
      </Fact>
      {consignment.deliver_by !== null && <Fact label="terms.deliverBy"><BlockTime height={consignment.deliver_by} /></Fact>}
      <Fact label="terms.dispute"><DisputeRules dispute={dispute} /></Fact>
    </>
  );
}

function DealFacts({ step, request }: { step: DealStep; request: ToSign }) {
  const { gaju } = useFormat();
  const { terms } = step;
  const { price } = terms;
  const fee = request.platform_fee;
  const deadline = <Fact label="terms.deliverBy"><BlockTime height={terms.deadline} /></Fact>;
  const paidWhen = <Fact label="terms.paidWhen"><PaidWhen terms={terms} /></Fact>;
  switch (step.kind) {
    case 'quote':
      return (
        <>
          {paidWhen}
          {deadline}
          <Fact label="terms.confirmers"><Confirmers wallets={terms.attestors} /></Fact>
          <Fact label="terms.validUntil"><BlockTime height={step.body.valid_until} /></Fact>
          {fee && (
            <Fact label="sign.quote.ifYouWin">
              <T id="sign.quote.fee" values={{ amount: gaju(fee.amount) }} />
              <small><FeeReason fee={fee} price={price} /></small>
            </Fact>
          )}
        </>
      );
    case 'accept':
      return (
        <>
          {paidWhen}
          {deadline}
          <Fact label="terms.confirmers"><Confirmers wallets={terms.attestors} /></Fact>
          <Swap terms={terms} />
          <Fact label="sign.yourPayment"><T id="sign.accept.nothingYet" /></Fact>
        </>
      );
    case 'book':
      return (
        <>
          {paidWhen}
          <Fact label="terms.confirmers"><Confirmers wallets={terms.attestors} /></Fact>
          <Fact label="sign.book.back"><T id="sign.book.backText" /> <BlockTime height={terms.deadline} /></Fact>
        </>
      );
    case 'confirm':
      return (
        <>
          {fee && (
            <Fact label="sign.confirm.what">
              <FeeText fee={fee} price={price} />
            </Fact>
          )}
          {fee && request.amount > fee.amount && (
            <Fact label="sign.confirm.held"><T id="sign.confirm.heldText" values={{ amount: gaju(request.amount - fee.amount) }} /></Fact>
          )}
          <Fact label="sign.quote.amount"><T id="sign.confirm.inFull" values={{ price: gaju(price) }} /></Fact>
          {deadline}
          <Fact label="terms.confirmBy"><BlockTime height={step.confirmBy} /></Fact>
        </>
      );
  }
}

type Fee = NonNullable<ToSign['platform_fee']>;

/** The fee and why it's that much. */
export function FeeText({ fee, price }: { fee: Fee; price: bigint }) {
  const { gaju } = useFormat();
  return <><T id="fee.is" values={{ amount: gaju(fee.amount) }} /> <FeeReason fee={fee} price={price} /></>;
}

function FeeReason({ fee, price }: { fee: Fee; price: bigint }) {
  const { number } = useFormat();
  const { id, pct } = feeReason(fee, price);
  return <T id={id} values={{ pct: number(pct) }} />;
}
