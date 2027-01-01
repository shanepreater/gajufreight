import { type ReactNode, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useLocation } from 'react-router';
import { mode } from '#mode';
import { ApiError, useShipment, useShipments, useSigning } from '../api/client.ts';
import type { SigningStatus } from '../api/schemas.ts';
import { type IconName, OutOfDate, Refusal, Tile, type Tone } from '../ui/basics.tsx';
import { useCast } from '../ui/company.tsx';
import { shortAddress, timeOfHeight, useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { TODO_PAGE } from '../ui/shipment.ts';
import { SignAmount, SignFacts } from './sign-facts.tsx';
import { type Prepared, type Step, useSend, wordsFor } from './sign-step.ts';

const FINAL_BLOCKS = 3; // key blocks on top before testnet can't drop it

type Stage = 'waiting' | 'submitted' | 'included' | 'done' | 'refused' | 'turnedDown' | 'expired' | 'replaced' | 'rejected' | 'lost';

/** What the person needs to know now. A refused call never counts as done. */
export function stageOf(status: SigningStatus | undefined, turnedDown: boolean, lost: boolean): Stage {
  if (lost) return 'lost';
  if (!status || status.state === 'waiting') return turnedDown ? 'turnedDown' : 'waiting';
  if (status.succeeded === false) return 'refused';
  return status.state === 'final' ? 'done' : status.state;
}

const RESULT: Record<Exclude<Stage, 'waiting'>, { icon: IconName; tone: Tone }> = {
  submitted: { icon: 'clock', tone: 'info' },
  included: { icon: 'clock', tone: 'info' },
  done: { icon: 'check', tone: 'success' },
  refused: { icon: 'alert', tone: 'error' },
  turnedDown: { icon: 'cross', tone: 'error' },
  expired: { icon: 'clock', tone: 'warn' },
  replaced: { icon: 'copy', tone: 'warn' },
  rejected: { icon: 'alert', tone: 'error' },
  lost: { icon: 'offline', tone: 'warn' },
};
const CAN_RETRY = new Set<Stage>(['turnedDown', 'expired', 'rejected']);

export function Sign() {
  const prepared = useLocation().state as Prepared | null;
  if (!prepared) return <Navigate to="/" replace />;
  // A new request starts afresh, with nothing left over from the last one.
  return <SignPanel key={prepared.request.id} {...prepared} />;
}

function SignPanel({ step, request }: Prepared) {
  const { nameOf } = useCast();
  const text = useText();
  const format = useFormat();
  const queries = useQueryClient();
  const { data: list } = useShipments();
  const signing = useSigning(request.id);
  const [turnedDown, setTurnedDown] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const { send, sending, refusal } = useSend({ replace: true });
  const lost = signing.error instanceof ApiError && signing.error.code === 'UNKNOWN_REQUEST';
  const stage = stageOf(signing.data, turnedDown, lost);
  useEffect(() => {
    void queries.invalidateQueries({ queryKey: ['shipments'] });
  }, [queries, stage]);

  const hash = signing.data?.tx_hash;
  const made = step.kind === 'request' && hash && list?.shipments.find(({ latest }) => latest?.tx_hash === hash)?.id;
  // Kept, as the next event on the shipment, such as a quote, replaces its latest.
  if (made && made !== created) setCreated(made);
  const shipment = step.kind === 'request' ? created : step.shipment.id;
  const names = { ...namesIn(step, nameOf), amount: 'pays' in step ? format.gaju(step.pays) : '' };
  const words = wordsFor(step);
  // Accepting only agrees the price: booking is the shipper's own next step.
  const next = step.kind === 'accept' && stage === 'done' ? '/book' : '';

  return (
    <>
      <PageHead title={text(`sign.${words}.title`, names)}
        lead={<T id="sign.as" values={{
          company: <><strong className="text-ink">{nameOf(request.signer)}</strong> <span className="mono">{shortAddress(request.signer)}</span></>,
        }} />} />
      {signing.error && !lost && (
        <OutOfDate since={format.time(signing.dataUpdatedAt || Date.now())} retry={() => void signing.refetch()} />
      )}
      {refusal && <Refusal error={refusal} />}
      <div className="sign-modal">
        <div className="stack">
          <SignAmount step={step} request={request} />
          <p className="irreversible"><T id={`sign.${words}.public`} values={names} /></p>
          <SignFacts step={step} request={request} />
        </div>
        <aside className="stack" aria-label={text('sign.panel')}>
          {stage === 'waiting' ? (
            <>
              <mode.Wallet request={request} />
              <Stages stage={stage} />
              {list && (
                <p className="muted text-sm">
                  <T id="sign.expires" values={{
                    time: format.time(timeOfHeight(request.expires_at, list.height)), height: format.number(request.expires_at),
                  }} />
                </p>
              )}
              <button className="btn quiet px-0" type="button" onClick={() => setTurnedDown(true)}>
                <T id="sign.turnedDown" />
              </button>
            </>
          ) : (
            <>
              <div className="row flex-nowrap items-start" role="status">
                <Tile name={RESULT[stage].icon} tone={RESULT[stage].tone} />
                <div>
                  <h2 className="mt-0"><T id={stage === 'done' ? `sign.${words}.done` : `sign.stage.${stage}`} /></h2>
                  <p className="m-0">{stage === 'done' && step.kind === 'scanIn'
                    ? <ScanInResult id={step.shipment.id} hash={hash} values={names} />
                    : <T id={stage === 'done' ? `sign.${words}.doneText` : `sign.stage.${stage}.text`} values={names} />}</p>
                  {stage === 'done' && names.next && <p><T id="sign.turn" values={{ company: names.next }} /></p>}
                </div>
              </div>
              {stage !== 'lost' && <Stages stage={stage} blocks={blocksOnTop(signing.data, list?.height)} />}
              <div className="row">
                {/* Asked for again on its own page, which checks that it's still this company's turn. */}
                {CAN_RETRY.has(stage) && (step.kind === 'scanIn' || step.kind === 'deliver' ? (
                  <Link className="btn primary" to={`/shipments/${step.shipment.id}${TODO_PAGE[step.kind]}`}><T id="sign.again" /></Link>
                ) : (
                  <button className="btn primary" type="button" disabled={sending} onClick={() => void send(step)}><T id="sign.again" /></button>
                ))}
                <Link className={stage === 'done' ? 'btn primary' : 'btn'} to={shipment ? `/shipments/${shipment}${next}` : '/'}>
                  <T id={next ? 'todo.book.action' : shipment ? 'action.view' : 'action.toShipments'} />
                </Link>
              </div>
            </>
          )}
        </aside>
      </div>
    </>
  );
}

/** The companies in a step's words, and whose turn it is after it. */
/** Someone else may have scanned in here first, and then this one paid nothing. */
function ScanInResult({ id, hash, values }: { id: string; hash: string | null | undefined; values: Record<string, string> }) {
  const events = useShipment(id).data?.timeline.filter(({ tx_hash }) => tx_hash === hash) ?? [];
  if (events.length === 0) return null; // not read yet
  return <T id={events.some(({ event }) => event === 'MilestonePaid') ? 'sign.scanIn.doneText' : 'sign.scanIn.nothingDue'} values={values} />;
}

function namesIn(step: Step, nameOf: (wallet: string) => string) {
  if (step.kind === 'request') return { shipper: nameOf(step.body.signer), forwarder: '', next: step.body.invited.map(nameOf)[0] ?? '' };
  const [shipper, forwarder] = [nameOf(step.shipment.shipper), nameOf(step.forwarder)];
  const next = { quote: shipper, accept: '', book: forwarder, confirm: '', scanIn: '', deliver: '' }[step.kind];
  return { shipper, forwarder, next };
}

const blocksOnTop = (status: SigningStatus | undefined, height: number | undefined) =>
  Math.min(Math.max((height ?? 0) - (status?.height ?? height ?? 0), 0), FINAL_BLOCKS);

type Mark = 'done' | 'now' | 'failed' | '';

function Stages({ stage, blocks = 0 }: { stage: Stage; blocks?: number }) {
  const text = useText();
  const unsigned = stage === 'turnedDown' || stage === 'expired' || stage === 'replaced';
  const failed = stage === 'refused' || stage === 'rejected';
  const marks: [Mark, Mark, Mark] =
    stage === 'waiting' ? ['now', '', '']
      : unsigned ? ['failed', '', '']
        : failed ? ['done', 'failed', '']
          : stage === 'done' ? ['done', 'done', 'done'] : ['done', 'now', ''];
  const seen: ReactNode =
    stage === 'refused' ? <><T id="stage.refused" /><small><T id="stage.refused.text" /></small></>
      : stage === 'rejected' ? <T id="stage.rejected" />
        : stage === 'included' ? <><T id="stage.seen" /><small><T id="stage.blocks" values={{ blocks, total: FINAL_BLOCKS }} /></small></>
          : stage === 'done' ? <T id="stage.seen" />
            : <><T id="stage.seen" /><small><T id="stage.seen.text" /></small></>;
  const first: MessageId = unsigned ? 'stage.notSigned' : stage === 'waiting' ? 'stage.waiting' : 'stage.signed';
  const rows: [Mark, ReactNode][] = [
    [marks[0], <><T id={first} />{(unsigned || stage === 'waiting') && <small><T id="stage.nothingYet" /></small>}</>],
    [marks[1], seen],
    [marks[2], <><T id="stage.final" /><small><T id={stage === 'done' ? 'stage.permanent' : 'stage.final.text'} /></small></>],
  ];
  return (
    <ol className="stages" aria-label={text('sign.progress')}>
      {rows.map(([mark, content], index) => (
        <li key={index} className={mark} aria-current={mark === 'now' || mark === 'failed' ? 'step' : undefined}>{content}</li>
      ))}
    </ol>
  );
}
