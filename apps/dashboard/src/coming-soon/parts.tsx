import { useId } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from '../ui/basics.tsx';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { EXAMPLE } from './example.ts';

export const COMING_SOON = '/coming-soon';

/** A message with the example's names filled in. */
export const E = ({ id }: { id: MessageId }) => <T id={id} values={EXAMPLE} />;

/** Goes to another part of a preview. It only moves around, so it's the one thing that works. */
export const Go = ({ to, id, primary }: { to: string; id: MessageId; primary?: boolean }) =>
  <Link className={`btn ${primary ? 'primary' : ''}`} to={`${COMING_SOON}/${to}`}><E id={id} /></Link>;

/** An action as it will look. Every preview sits in a disabled fieldset, so it can't be pressed. */
export function Soon({ id, icon, look = '' }: { id: MessageId; icon?: IconName; look?: 'primary' | 'danger' | 'block' | 'primary block' | '' }) {
  return <button className={`btn ${look}`} type="button">{icon && <Icon name={icon} />} <E id={id} /></button>;
}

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
  const text = useText();
  return (
    <div className="grids-qr" role="group" aria-label={text('signIn.kind')}>
      <div className="stack grow basis-56">
        <span className="kind"><T id="signIn.kind" /></span>
        <Soon id="wallet.open" icon="open" look="primary block" />
        <Soon id="wallet.copy" icon="copy" look="block" />
      </div>
    </div>
  );
}
