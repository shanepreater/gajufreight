import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { HELD, gajus } from './example.ts';
import { E, Field, Go, Notice, type Screen, Soon } from './parts.tsx';

const KINDS = ['demurrage', 'detention', 'waiting', 'redelivery', 'duty', 'other'] as const;
const STORAGE = gajus(120);

type State = 'proposed' | 'waiting' | 'paid' | 'declined';
interface Charge { kind: (typeof KINDS)[number]; amount: bigint; state: State }
const TONE: Record<State, BadgeTone> = { proposed: 'pending', waiting: 'pending', paid: 'final', declined: '' };

const storage = (state: State): Charge => ({ kind: 'demurrage', amount: STORAGE, state });
const again = (state: State): Charge => ({ kind: 'redelivery', amount: gajus(60), state });
const DECLINED: Charge = { kind: 'waiting', amount: gajus(40), state: 'declined' };

function Charges({ charges, children }: { charges: Charge[]; children: ReactNode }) {
  const { gaju } = useFormat();
  const text = useText();
  return (
    <section className="card">
      <ul className="scan-list">
        {charges.map(({ kind: each, amount, state }) => {
          const kind = text(`charges.kind.${each}`);
          return (
            <li key={each} className="flex-wrap">
              <span className="grow basis-56"><strong>{kind}</strong><br /><Badge tone={TONE[state]}><E id={`charges.${state}`} /></Badge></span>
              <strong className="amount">{gaju(amount)}</strong>
              {state === 'proposed' && (
                <span className="row">
                  <Soon id="charges.accept" values={{ amount: gaju(amount) }} name={text('charges.accept.of', { amount: gaju(amount), kind })} />
                  <Soon id="charges.decline" name={text('charges.decline.of', { kind })} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="muted mt-3 text-sm">{children}</p>
      <p className="muted mb-0 text-sm"><T id="charges.outside" /></p>
    </section>
  );
}

const Propose = () => (
  <section className="card stack">
    <Field label="charges.kind" options={KINDS.map((kind): MessageId => `charges.kind.${kind}`)} />
    <Field label="charges.amount" value="120" />
    <Field label="charges.why" value="3 days’ storage while customs held the container." rows={2} />
    <Field label="charges.proof" hint="charges.proof.hint" file />
    <p className="irreversible"><T id="charges.public" /></p>
    <Soon id="charges.review" look="primary" />
    <p className="muted text-sm"><T id="charges.limits" /></p>
  </section>
);

const Yours = () => <Charges charges={[again('waiting'), storage('paid'), DECLINED]}><T id="charges.toYou" /></Charges>;
const Answer = () => <Charges charges={[storage('proposed'), again('proposed'), DECLINED]}><E id="charges.apart" /></Charges>;

function Done() {
  const { gaju } = useFormat();
  return (
    <>
      <Notice tone="success" icon="check" title="charges.done.title" values={{ amount: gaju(STORAGE) }}>
        <E id="charges.done.text" values={{ held: gaju(HELD) }} />
      </Notice>
      <Charges charges={[storage('paid'), again('proposed'), DECLINED]}><E id="charges.apart" /></Charges>
    </>
  );
}

const COMMON = { title: 'charges.title', lead: 'soon.shipment' } as const;

/** They pass straight from payer to payee, outside the price and any dispute (ADR 0020). */
export const CHARGES: Screen = {
  title: 'charges.title',
  about: 'charges.about',
  icon: 'file',
  parts: {
    propose: { name: 'charges.propose', lead: 'charges.propose.lead', width: 'form', Body: Propose },
    yours: { name: 'charges.yours', ...COMMON, action: <Go to="charges/propose" id="charges.propose" />, Body: Yours },
    answer: { name: 'charges.answer', ...COMMON, Body: Answer },
    done: { name: 'charges.done', ...COMMON, Body: Done },
  },
};
