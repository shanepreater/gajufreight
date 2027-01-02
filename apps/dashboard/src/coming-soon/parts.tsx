import { type ComponentType, type ReactNode, useId } from 'react';
import { Link } from 'react-router';
import { type BadgeTone, Icon, type IconName, Op, type Tone } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T, type TextValues, useText } from '../ui/language.tsx';
import { EXAMPLE, HELD, PAID } from './example.ts';

export const COMING_SOON = '/coming-soon';

/** One part of a screen: a step, or how it looks in another situation. */
export interface Part {
  /** On its tab. */
  name: MessageId;
  title?: MessageId;
  lead?: MessageId;
  badge?: { tone: BadgeTone; id: MessageId };
  action?: ReactNode;
  width?: 'form' | 'phone';
  Body: ComponentType;
}
export interface Screen { title: MessageId; about: MessageId; icon: IconName; parts: Record<string, Part> }

interface Message { id: MessageId; values?: TextValues }

/** A message with the example's names filled in, and any amounts or dates it needs. */
export const E = ({ id, values }: Message) => <T id={id} values={{ ...EXAMPLE, ...values }} />;

type Look = 'primary' | 'danger' | 'block' | 'primary block';
/** `name` says more than the words on it, where several look the same. */
interface ActionProps { id: MessageId; look?: Look; name?: string }

/** Goes to another part of a preview. It only moves around, so it's the one thing that works. */
export const Go = ({ to, id, look = '' as Look, name }: ActionProps & { to: `${string}/${string}` }) =>
  <Link className={`btn ${look}`} to={`${COMING_SOON}/${to}`} aria-label={name}><E id={id} /></Link>;

/** An action as it will look. Every preview sits in a disabled fieldset, so it can't be pressed. */
export const Soon = ({ id, values, icon, look = '' as Look, name }: ActionProps & { values?: TextValues; icon?: IconName }) =>
  <button className={`btn ${look}`} type="button" aria-label={name}>{icon && <Icon name={icon} />} <E id={id} values={values} /></button>;

/** A deadline as a time, with the block that really counts beside it (`BlockTime` in a real page). */
export function By({ time, block }: { time: number; block: number }) {
  const { deadline, number } = useFormat();
  return <><T id="terms.about" values={{ time: deadline(time) }} /> <small><T id="terms.block" values={{ height: number(block) }} /></small></>;
}

interface NoticeProps { tone: Tone; icon: IconName; title: MessageId; values?: TextValues; children: ReactNode; action?: ReactNode }

export const Notice = ({ tone, icon, title, values, children, action }: NoticeProps) => (
  <div className={`alert ${tone}`}>
    <Icon name={icon} /><div><strong><E id={title} values={values} /></strong><p>{children}</p></div>{action}
  </div>
);

interface FieldProps { label: MessageId; hint?: MessageId; value?: string; file?: boolean; rows?: number; options?: readonly MessageId[] }

export function Field({ label, hint, value, file, rows, options }: FieldProps) {
  const id = useId();
  const text = useText();
  const common = { id, defaultValue: value, 'aria-describedby': hint && `${id}-hint` };
  return (
    <div>
      <label htmlFor={id}><T id={label} /></label>
      {hint && <span className="hint" id={`${id}-hint`}><E id={hint} /></span>}
      {options ? <select {...common}>{options.map((each) => <option key={each}>{text(each)}</option>)}</select>
        : rows ? <textarea rows={rows} {...common} /> : <input type={file ? 'file' : 'text'} {...common} />}
    </div>
  );
}

/** Where the agreed price is: some paid, the rest still held or given back. */
export function Money({ held = 'payment.held', icon = 'lock', children }: { held?: MessageId; icon?: IconName; children?: ReactNode }) {
  const { gaju } = useFormat();
  const id = useId();
  return (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}><T id="payment.title" /></h2>
      <dl className="sums">
        <div><dt><Icon name="check" /> <T id="payment.paid" /></dt><dd>{gaju(PAID)}</dd></div>
        <Op sign={'+'} />
        <div><dt><Icon name={icon} /> <T id={held} /></dt><dd>{gaju(HELD)}</dd></div>
        <Op sign={'='} />
        <div className="total"><dt><T id="payment.price" /></dt><dd>{gaju(PAID + HELD)}</dd></div>
      </dl>
      {children && <p className="muted mt-3 mb-0 text-sm">{children}</p>}
    </section>
  );
}

/** What the wallet will be asked for. There's no request behind it, so no code to scan either. */
export function WalletBox() {
  const id = useId();
  return (
    <div className="grids-qr" role="group" aria-labelledby={id}>
      <div className="stack grow basis-56">
        <span className="kind" id={id}><T id="signIn.kind" /></span>
        <Soon id="wallet.open" icon="open" look="primary block" />
        <Soon id="wallet.copy" icon="copy" look="block" />
      </div>
    </div>
  );
}
