import { type ReactNode, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { mode } from '#mode';
import { ApiError, useShipments, useSigning } from '../api/client.ts';
import type { SigningStatus } from '../api/schemas.ts';
import { ErrorText, Fact, Icon, type IconName, OutOfDate, Tile, type Tone } from '../ui/basics.tsx';
import { placeId, useCast } from '../ui/company.tsx';
import { shortAddress, timeOfHeight, useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { packageCount } from '../ui/shipment.ts';
import { type Prepared, prepare } from './sign-step.ts';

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
  const navigate = useNavigate();
  const { data: list } = useShipments();
  const signing = useSigning(request.id);
  const [turnedDown, setTurnedDown] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Error | null>(null);
  const lost = signing.error instanceof ApiError && signing.error.code === 'UNKNOWN_REQUEST';
  const stage = stageOf(signing.data, turnedDown, lost);
  useEffect(() => {
    void queries.invalidateQueries({ queryKey: ['shipments'] });
  }, [queries, stage]);

  const { body } = step;
  const { consignment, dispute } = body;
  const [unit] = consignment.units;
  const place = (code: string) => text(placeId(code), { code });
  const hash = signing.data?.tx_hash;
  const made = hash && list?.shipments.find(({ latest }) => latest?.tx_hash === hash)?.id;
  // Kept, as the next event on the shipment, such as a quote, replaces its latest.
  if (made && made !== created) setCreated(made);
  const again = () =>
    prepare(step).then(
      (state) => navigate('/sign', { state, replace: true }),
      (error: Error) => setRefusal(error),
    );

  return (
    <>
      <PageHead title={text(`sign.${step.kind}.title`)}
        lead={<T id="sign.as" values={{
          company: <><strong className="text-ink">{nameOf(request.signer)}</strong> <span className="mono">{shortAddress(request.signer)}</span></>,
        }} />} />
      {signing.error && !lost && (
        <OutOfDate since={format.time(signing.dataUpdatedAt || Date.now())} retry={() => void signing.refetch()} />
      )}
      {refusal && (
        <div className="alert error" role="alert">
          <Icon name="alert" /><div><strong><T id="problem.title" /></strong><p><ErrorText error={refusal} /></p></div>
        </div>
      )}
      <div className="sign-modal">
        <div className="stack">
          <div className="card fill">
            <p className="muted m-0 text-sm font-semibold"><T id="sign.youPay" /></p>
            <p className="figure">{request.amount === 0n ? <T id="sign.noPayment" /> : format.gaju(request.amount)}</p>
          </div>
          <p className="irreversible"><T id={`sign.${step.kind}.public`} /></p>
          <dl className="facts">
            <Fact label="sign.goesTo">{format.list(body.invited.map(nameOf))}</Fact>
            <Fact label="request.fact.load">
              {consignment.units.length === 1 && unit ? (
                <T id="sign.load" values={{
                  count: unit.count,
                  size: [unit.length_mm, unit.width_mm, unit.height_mm].map((mm) => format.number(mm / 10)).join(' × '),
                  weight: format.number(unit.weight_g / 1000),
                }} />
              ) : <T id="shipment.packages" values={{ count: packageCount(consignment) }} />}
            </Fact>
            <Fact label="request.fact.route">
              <T id="shipment.route" values={{ from: place(consignment.origin), to: place(consignment.destination) }} />
              <small>{consignment.incoterm}</small>
            </Fact>
            {consignment.deliver_by !== null && list && (
              <Fact label="terms.deliverBy">
                <T id="terms.about" values={{ time: format.deadline(timeOfHeight(consignment.deliver_by, list.height)) }} />
                <small><T id="terms.block" values={{ height: format.number(consignment.deliver_by) }} /></small>
              </Fact>
            )}
            <Fact label="terms.dispute">
              <T id="terms.disputeText" values={{
                quorum: format.number(dispute.quorum), panel: format.number(dispute.panel.length), pct: format.number(dispute.fallback),
              }} />
            </Fact>
            <Fact label="sign.networkFee"><T id="sign.about" values={{ amount: format.roughGaju(request.network_fee) }} /></Fact>
          </dl>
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
                  <h2 className="mt-0"><T id={stage === 'done' ? `sign.${step.kind}.done` : `sign.stage.${stage}`} /></h2>
                  <p className="m-0"><T id={stage === 'done' ? `sign.${step.kind}.doneText` : `sign.stage.${stage}.text`} /></p>
                </div>
              </div>
              {stage !== 'lost' && <Stages stage={stage} blocks={blocksOnTop(signing.data, list?.height)} />}
              <div className="row">
                {CAN_RETRY.has(stage) && (
                  <button className="btn primary" type="button" onClick={() => void again()}><T id="sign.again" /></button>
                )}
                <Link className={stage === 'done' ? 'btn primary' : 'btn'} to={created ? `/shipments/${created}` : '/'}>
                  <T id={created ? 'action.view' : 'action.toShipments'} />
                </Link>
              </div>
            </>
          )}
        </aside>
      </div>
    </>
  );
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
