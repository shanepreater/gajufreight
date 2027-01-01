import { type ComponentType, type ReactNode, useId } from 'react';
import { Link } from 'react-router';
import { type BadgeTone, Icon, type IconName } from '../ui/basics.tsx';
import { type MessageId, T } from '../ui/language.tsx';
import { EXAMPLE } from './example.ts';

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

/** A message with the example's names filled in. */
export const E = ({ id }: { id: MessageId }) => <T id={id} values={EXAMPLE} />;

type Look = 'primary' | 'danger' | 'block' | 'primary block';
/** `name` says more than the words on it, where several look the same. */
interface ActionProps { id: MessageId; look?: Look; name?: string }

/** Goes to another part of a preview. It only moves around, so it's the one thing that works. */
export const Go = ({ to, id, look = '' as Look, name }: ActionProps & { to: `${string}/${string}` }) =>
  <Link className={`btn ${look}`} to={`${COMING_SOON}/${to}`} aria-label={name}><E id={id} /></Link>;

/** An action as it will look. Every preview sits in a disabled fieldset, so it can't be pressed. */
export const Soon = ({ id, icon, look = '' as Look, name }: ActionProps & { icon?: IconName }) =>
  <button className={`btn ${look}`} type="button" aria-label={name}>{icon && <Icon name={icon} />} <E id={id} /></button>;

interface NoticeProps { tone: 'info' | 'warn' | 'error'; icon: IconName; title: MessageId; children: ReactNode; action?: ReactNode }

export const Notice = ({ tone, icon, title, children, action }: NoticeProps) => (
  <div className={`alert ${tone}`}>
    <Icon name={icon} /><div><strong><E id={title} /></strong><p>{children}</p></div>{action}
  </div>
);

interface FieldProps { label: MessageId; hint?: MessageId; value?: string; file?: boolean; rows?: number }

export function Field({ label, hint, value, file, rows }: FieldProps) {
  const id = useId();
  const common = { id, defaultValue: value, 'aria-describedby': hint && `${id}-hint` };
  return (
    <div>
      <label htmlFor={id}><T id={label} /></label>
      {hint && <span className="hint" id={`${id}-hint`}><T id={hint} /></span>}
      {rows ? <textarea rows={rows} {...common} /> : <input type={file ? 'file' : 'text'} {...common} />}
    </div>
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
