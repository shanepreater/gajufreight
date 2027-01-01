import { type ReactNode, useState } from 'react';
import { ApiError, useGoods } from '../api/client.ts';
import type { Goods, Shipment, Terms } from '../api/schemas.ts';
import { Fact, Help, Icon, Loading, Problem, Refusal } from '../ui/basics.tsx';
import { placeId, useCast } from '../ui/company.tsx';
import { useFormat } from '../ui/format.ts';
import { T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { nextPayment } from '../ui/shipment.ts';
import { ShipmentRef } from '../ui/terms.tsx';
import { Choose, PackageCheck } from './package-check.tsx';
import { deliveryWords, useSend } from './sign-step.ts';

const MISSING = ['scan.missing.notArrived', 'scan.missing.heldBack', 'scan.missing.unreadable', 'scan.missing.other'] as const;
const NO_CODE = ['deliver.noCode.safePlace', 'deliver.noCode.notHad'] as const;

interface MoveProps { shipment: Shipment; terms: Terms }

/** Both steps start from what was packed, which only this system knows: the chain holds its hash. */
function WithGoods({ shipment, title, children }: { shipment: Shipment; title: string; children: (goods: Goods) => ReactNode }) {
  const { data, error, refetch } = useGoods(shipment.id);
  return (
    <>
      <PageHead title={title} back lead={<ShipmentRef shipment={shipment} />} />
      {data ? children(data) : error ? <Problem error={error} retry={() => void refetch()} /> : <Loading id="loading.shipment" />}
    </>
  );
}

/** A port says the goods are in its hands, which pays its stage. */
export function ScanIn({ shipment, terms }: MoveProps) {
  const { me } = useCast();
  const text = useText();
  const code = me.place ?? '';
  return (
    <WithGoods shipment={shipment} title={text('scan.title', { place: text(placeId(code), { code }) })}>
      {(goods) => <ScanInForm shipment={shipment} terms={terms} goods={goods} location={code} />}
    </WithGoods>
  );
}

function ScanInForm({ shipment, terms, goods, location }: MoveProps & { goods: Goods; location: string }) {
  const { me, nameOf } = useCast();
  const { gaju, list } = useFormat();
  const text = useText();
  const { send, sending, refusal } = useSend();
  const [here, setHere] = useState<string[]>([]);
  const [why, setWhy] = useState<(typeof MISSING)[number]>(MISSING[0]);
  const [note, setNote] = useState('');
  const pays = nextPayment(terms);
  const missing = goods.packages.filter(({ id }) => !here.includes(id));
  const forwarder = shipment.forwarder ?? '';
  const submit = () => void send({
    kind: 'scanIn', shipment, forwarder, terms, pays, total: goods.packages.length,
    body: { signer: me.wallet, location, packages: here, note: [missing.length > 0 && text(why), note.trim()].filter(Boolean).join('. ') },
  });
  return (
    <Columns check={<PackageCheck packages={goods.packages} here={here} change={setHere} />}>
      {here.length > 0 && missing.length > 0 && (
        <>
          <div className="alert warn" role="status">
            <Icon name="alert" />
            <div>
              <strong><T id="scan.missing.title" values={{ labels: list(missing.map(({ id }) => id)), count: missing.length }} /></strong>
              <p><T id="scan.missing.text" /></p>
            </div>
          </div>
          <Choose title="scan.missing.where" answers={MISSING} chosen={why} choose={setWhy} />
        </>
      )}
      <div>
        <label htmlFor="note"><T id="scan.note" /></label>
        <input id="note" autoComplete="off" maxLength={300} value={note} aria-describedby="note-hint" onChange={({ target }) => setNote(target.value)} />
        <span className="hint" id="note-hint"><T id="scan.note.hint" /></span>
      </div>
      <p className="irreversible mb-0"><T id="sign.scanIn.public" values={{ amount: gaju(pays), forwarder: nameOf(forwarder) }} /></p>
      {refusal && <Refusal error={refusal} />}
      <button className="btn primary block" type="button" disabled={sending || here.length === 0} onClick={submit}>
        {sending ? <T id="sign.preparing" /> : here.length === 0 ? <T id="scan.none" />
          : <T id="scan.send" values={{ here: here.length, count: goods.packages.length }} />}
      </button>
    </Columns>
  );
}

/** The delivery company hands the goods over. The customer's code proves they met. */
export function Deliver({ shipment, terms }: MoveProps) {
  const { consignment } = shipment;
  const text = useText();
  const code = consignment.destination;
  return (
    <WithGoods shipment={shipment} title={text('deliver.title', { place: text(placeId(code), { code }) })}>
      {(goods) => <DeliverForm shipment={shipment} terms={terms} goods={goods} />}
    </WithGoods>
  );
}

const codeFrom = (typed: string) => typed.normalize('NFKC').replace(/\s/g, '');

function DeliverForm({ shipment, terms, goods }: MoveProps & { goods: Goods }) {
  const { me, nameOf } = useCast();
  const { gaju, duration } = useFormat();
  const text = useText();
  const { send, sending, refusal, setRefusal } = useSend();
  const [here, setHere] = useState<string[]>([]);
  const [receivedBy, setReceivedBy] = useState('');
  const [typed, setTyped] = useState('');
  const [noCode, setNoCode] = useState(false);
  const [why, setWhy] = useState<(typeof NO_CODE)[number]>(NO_CODE[0]);
  const [incomplete, setIncomplete] = useState(false);
  const pays = nextPayment(terms);
  const isAll = here.length === goods.packages.length;
  const proven = isAll && !noCode;
  const words = deliveryWords(pays, proven);
  const forwarder = shipment.forwarder ?? '';
  const code = codeFrom(typed);
  const wrong = refusal instanceof ApiError && refusal.code === 'WRONG_DELIVERY_CODE';
  const submit = () => {
    if (!noCode && !/^\d{6}$/.test(code)) {
      setRefusal(null);
      setIncomplete(true);
      return;
    }
    const name = receivedBy.trim();
    void send({
      kind: 'deliver', shipment, forwarder, terms, pays, total: goods.packages.length, hasCode: !noCode, proven,
      challenge: shipment.dispute.challenge,
      body: { signer: me.wallet, packages: here },
    }, {
      note: [name && text('deliver.receivedBy.note', { name }), noCode && text(why)].filter(Boolean).join('. '),
      ...(!noCode && { code }),
    });
  };
  const values = { amount: gaju(pays), forwarder: nameOf(forwarder), time: duration(shipment.dispute.challenge) };
  return (
    <Columns check={<PackageCheck packages={goods.packages} here={here} change={setHere} />}>
      <dl className="facts"><Fact label="request.deliverTo">{goods.deliver_to}</Fact></dl>
      <div>
        <label htmlFor="received"><T id="deliver.receivedBy" /></label>
        <input id="received" autoComplete="off" maxLength={100} value={receivedBy} aria-describedby="received-hint"
          onChange={({ target }) => setReceivedBy(target.value)} />
        <span className="hint" id="received-hint"><T id="scan.note.hint" /></span>
      </div>
      {noCode ? <Choose title="deliver.noCode.why" answers={NO_CODE} chosen={why} choose={setWhy} /> : (
        <div>
          <div className="row"><label className="m-0" htmlFor="code"><T id="deliver.code" /></label>
            <Help id="h-code" title="deliver.code"><p><T id="deliver.code.help" /></p><p><T id="deliver.code.without" /></p></Help></div>
          <input id="code" className="mono text-2xl" inputMode="numeric" autoComplete="off" value={typed}
            aria-invalid={incomplete || wrong || undefined} aria-describedby={incomplete ? 'code-problem' : wrong ? 'refusal' : undefined}
            onChange={({ target }) => { setTyped(target.value); setIncomplete(false); setRefusal(null); }} />
          {incomplete && <p className="field-error" id="code-problem" role="alert"><Icon name="alert" /> <T id="deliver.code.incomplete" /></p>}
        </div>
      )}
      <button className="btn quiet px-0" type="button" onClick={() => { setNoCode(!noCode); setRefusal(null); setIncomplete(false); }}>
        <T id={noCode ? 'deliver.enterCode' : 'deliver.noCode'} />
      </button>
      {here.length > 0 && words === 'held' && (
        <div className="alert warn" role="status">
          <Icon name="clock" />
          <div><strong><T id={isAll ? 'deliver.held.title' : 'deliver.short.title'} values={{ ...values, here: here.length, count: goods.packages.length }} /></strong>
            <p><T id="deliver.held.text" values={values} /></p></div>
        </div>
      )}
      <p className="irreversible mb-0"><T id={`sign.${words}.public`} values={values} /></p>
      {refusal && <div id="refusal"><Refusal error={refusal} /></div>}
      <button className="btn primary block" type="button" disabled={sending || here.length === 0} onClick={submit}>
        {sending ? <T id="sign.preparing" /> : here.length === 0 ? <T id="scan.none" />
          : <T id="deliver.send" values={{ here: here.length, count: goods.packages.length }} />}
      </button>
    </Columns>
  );
}

const Columns = ({ check, children }: { check: ReactNode; children: ReactNode }) => (
  <div className="grid items-start lg:grid-cols-[1.4fr_1fr]">
    {check}
    <section className="card stack lg:sticky lg:top-16">{children}</section>
  </div>
);
