import type { ReactNode } from 'react';
import { ApiError } from '../api/client.ts';
import { type MessageId, T, knownMessage, useText } from './language.tsx';

export type IconName =
  | 'ship' | 'truck' | 'door' | 'crane' | 'box' | 'check' | 'clock' | 'lock' | 'alert' | 'cross'
  | 'file' | 'shield' | 'copy' | 'open' | 'back' | 'pen' | 'offline' | 'coin' | 'down' | 'scales';

/** Decoration beside a word, never on its own. */
export const Icon = ({ name }: { name: IconName }) => (
  <span className={`icon i-${name}`} aria-hidden="true" />
);

export type Tone = 'info' | 'warn' | 'error' | 'success';
export const Tile = ({ name, tone }: { name: IconName; tone?: Tone }) => (
  <span className={`tile ${tone ?? ''}`}><Icon name={name} /></span>
);

export type BadgeTone = 'pending' | 'final' | 'ok' | 'warn' | 'error' | 'money' | 'custody' | '';
export const Badge = ({ tone, children }: { tone: BadgeTone; children: ReactNode }) => (
  <span className={`badge ${tone}`}>{children}</span>
);

export function Fact({ label, children }: { label: MessageId; children: ReactNode }) {
  return <div><dt><T id={label} /></dt><dd>{children}</dd></div>;
}

/** Between the parts of a sum. */
export const Op = ({ sign }: { sign: string }) => <div className="op" aria-hidden="true">{sign}</div>;

export function Loading({ id }: { id: MessageId }) {
  return (
    <>
      <p className="sr-only" role="status"><T id={id} /></p>
      <div className="card stack" aria-hidden="true">
        <span className="skeleton w-1/3" />
        <span className="skeleton h-10 w-full" />
        <span className="skeleton h-10 w-full" />
      </div>
    </>
  );
}

const codeOf = (error: Error) => (error instanceof ApiError ? error.code : error.message);

/** An error's plain words. The code shows only when we have none for it. */
export function ErrorText({ error }: { error: Error }) {
  const code = codeOf(error);
  return <T id={knownMessage(`error.${code}`, 'error.other')} values={{ code }} />;
}

/** After a restart the API reads the chain first. That's a wait, not a fault. */
export const isStillReading = (error: Error | null) => error !== null && codeOf(error) === 'NOT_READ_YET';

/** Nothing can be shown: what happened, and one next step. */
export function Problem({ error, retry }: { error: Error; retry: () => void }) {
  if (isStillReading(error)) {
    return <p className="alert info" role="status"><ErrorText error={error} /></p>;
  }
  return (
    <div className="alert error" role="alert">
      <Icon name="alert" />
      <div><strong><T id="problem.title" /></strong><p><ErrorText error={error} /></p></div>
      <button className="btn" type="button" onClick={retry}><T id="action.tryAgain" /></button>
    </div>
  );
}

/** One step was refused; the page stays as it was. */
export function Refusal({ error }: { error: Error }) {
  return (
    <div className="alert error" role="alert">
      <Icon name="alert" /><div><strong><T id="problem.title" /></strong><p><ErrorText error={error} /></p></div>
    </div>
  );
}

/** What's on the page still stands, but it isn't being refreshed. */
export function OutOfDate({ since, retry, text = 'stale.text' }: { since: string; retry?: () => void; text?: MessageId }) {
  return (
    <div className="alert warn max-sm:flex-wrap" role="status">
      <Icon name="offline" />
      <div>
        <strong><T id="stale.title" /></strong>
        <p><T id={text} values={{ time: since }} /></p>
      </div>
      {retry && <button className="btn max-sm:w-full" type="button" onClick={retry}><T id="action.tryAgain" /></button>}
    </div>
  );
}

export function Help({ id, title, children }: { id: string; title: MessageId; children: ReactNode }) {
  const text = useText();
  return (
    <>
      <button className="help" type="button" popoverTarget={id}
        aria-label={text('help.about', { topic: text(title) })} />
      <div className="help-pop" id={id} popover="auto">
        <h3><T id={title} /></h3>
        {children}
        <button className="btn" type="button" popoverTarget={id} popoverTargetAction="hide">
          <T id="action.close" />
        </button>
      </div>
    </>
  );
}
