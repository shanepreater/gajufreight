import { type FormEvent, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useShipments } from '../api/client.ts';
import type { NewRequest } from '../api/schemas.ts';
import { Badge, ErrorText, Fact, Help, Icon } from '../ui/basics.tsx';
import { placeId, useCast } from '../ui/company.tsx';
import { BLOCK_MS, heightAtTime, useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { type Step, prepare } from './sign-step.ts';

const PLACES = ['CNYTN', 'CNNGB', 'NLRTM', 'NLTLB', 'GBFXT', 'NZAKL'];
const INCOTERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];
const MAX_PACKAGES = 20; // each has a line to describe it
const MAX_SIZE = 100_000; // cm or kg
const PER_UNIT = { length: 10, width: 10, height: 10, weight: 1000 }; // sent as whole mm and g
const DAY = 86_400_000;
// The approved terms: 2 of 3 within 3 days, else half each; 1 day to challenge a delivery.
const DISPUTE = { quorum: 2, window: 1440, fallback: 50, challenge: 480 };
export const SIZES = ['count', 'length', 'width', 'height', 'weight'] as const;

type Line = Record<(typeof SIZES)[number], string>;
interface Form {
  lines: Line[];
  /** By package. It can be longer than the load, so changing the number loses nothing typed. */
  contents: string[];
  origin: string;
  destination: string;
  incoterm: string;
  deliverBy: string;
  name: string;
  address: string;
  invited: string[];
}
type Problems = Partial<Record<string, MessageId>>;

const isoDay = (ms: number) => new Date(ms).toLocaleDateString('sv'); // yyyy-mm-dd, local time
const endOfDay = (day: string) => new Date(`${day}T23:59`).getTime();

/** The sizes as numbers, or NaN where they aren't. `read` knows the language's decimal mark. */
type Sizes = Record<(typeof SIZES)[number], number>;
export const sizesOf = ({ lines }: Form, read: (typed: string) => number): Sizes[] =>
  lines.map(({ count, length, width, height, weight }) => ({
    count: read(count), length: read(length), width: read(width), height: read(height), weight: read(weight),
  }));
const countOf = (sizes: Sizes[]) => sizes.reduce((sum, { count }) => sum + (Number.isInteger(count) ? count : 0), 0);
const contentsOf = (form: Form, count: number) =>
  Array.from({ length: Math.min(count, MAX_PACKAGES) }, (_, index) => form.contents[index] ?? '');
/** A size as it's sent: `Count` in the API's models. */
const sent = (sizes: Sizes, size: keyof typeof PER_UNIT) => Math.round(sizes[size] * PER_UNIT[size]);

export function problemsIn(form: Form, load: Sizes[], now: number): Problems {
  const found: Problems = {};
  load.forEach((sizes, index) => {
    if (!(sizes.count > 0 && Number.isInteger(sizes.count))) found[`count-${index}`] = 'request.problem.count';
    for (const size of ['length', 'width', 'height', 'weight'] as const) {
      if (!(sent(sizes, size) > 0 && sizes[size] <= MAX_SIZE)) found[`${size}-${index}`] = `request.problem.${size}`;
    }
  });
  if (countOf(load) > MAX_PACKAGES) found['count-0'] = 'request.problem.tooMany';
  contentsOf(form, countOf(load)).forEach((text, index) => {
    if (!text.trim()) found[`contents-${index}`] = 'request.problem.contents';
  });
  if (form.origin === form.destination) found.destination = 'request.problem.destination';
  if (!(form.deliverBy > isoDay(now))) found.deliverBy = 'request.problem.deliverBy';
  if (!form.name.trim()) found.name = 'request.problem.name';
  if (!form.address.trim()) found.address = 'request.problem.address';
  if (form.invited.length === 0) found.invited = 'request.problem.invited';
  return found;
}

export function RequestQuotes() {
  const { me, companies, nameOf } = useCast();
  const text = useText();
  const format = useFormat();
  const navigate = useNavigate();
  const height = useShipments().data?.height;
  const forwarders = companies.filter(({ kinds, wallet }) => kinds.includes('forwarder') && wallet);
  const panel = companies.flatMap(({ kinds, wallet }) => (kinds.includes('arbiter') && wallet ? [wallet] : []));
  const receiver = companies.find(({ kinds }) => kinds.includes('consignee'));
  // Filled in with the demo's shipment, so it can be sent at once.
  const [form, setForm] = useState<Form>(() => ({
    lines: [{ count: '3', length: '120', width: '100', height: '150', weight: '450' }],
    contents: ['Table lamps', 'Kitchenware', 'Textiles'],
    origin: 'CNYTN',
    destination: 'NLTLB',
    incoterm: 'FCA',
    deliverBy: isoDay(Date.now() + 38 * DAY),
    name: receiver?.name ?? '',
    address: receiver?.address ?? '',
    invited: forwarders.flatMap(({ wallet }) => wallet ?? []),
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<Error | null>(null);
  const alert = useRef<HTMLDivElement>(null);
  const set = (change: Partial<Form>) => setForm((before) => ({ ...before, ...change }));
  const place = (code: string) => text(placeId(code), { code });
  const found = Object.values(problems).filter((id) => id !== undefined);
  const load = sizesOf(form, format.typed);
  const count = countOf(load);
  const contents = contentsOf(form, count);
  const weight = load.reduce((sum, sizes) => sum + sizes.count * sizes.weight, 0);

  if (me.role !== 'shipper') {
    return (
      <>
        <PageHead title={text('request.title')} back />
        <p className="alert info"><T id="request.shippersOnly" /></p>
      </>
    );
  }

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = problemsIn(form, load, Date.now());
    setProblems(wrong);
    setRefusal(null);
    if (Object.keys(wrong).length > 0) {
      requestAnimationFrame(() => alert.current?.focus());
      return;
    }
    if (height === undefined) return setRefusal(new Error('UNREACHABLE'));
    const body: NewRequest = {
      signer: me.wallet,
      invited: form.invited,
      consignment: {
        units: load.map((line) => ({
          count: line.count,
          length_mm: sent(line, 'length'),
          width_mm: sent(line, 'width'),
          height_mm: sent(line, 'height'),
          weight_g: sent(line, 'weight'),
        })),
        origin: form.origin,
        destination: form.destination,
        incoterm: form.incoterm,
        deliver_by: heightAtTime(endOfDay(form.deliverBy), height),
      },
      dispute: { panel, ...DISPUTE },
      goods: { packages: contents, deliver_to: `${form.name}, ${form.address}` },
    };
    const step: Step = { kind: 'request', path: '/shipments', body };
    setSending(true);
    try {
      await navigate('/sign', { state: await prepare(step) });
    } catch (error) {
      setRefusal(error as Error);
      setSending(false);
    }
  };

  /** A field's error, tied to it for screen readers. */
  const wrong = (id: string) => ({
    'aria-invalid': problems[id] ? true : undefined,
    'aria-describedby': problems[id] ? `${id}-problem` : undefined,
  });
  const problemText = (id: string) => {
    const problem = problems[id];
    const size = id.split('-')[0] as keyof typeof PER_UNIT;
    const limits = size in PER_UNIT
      ? { min: format.number(1 / PER_UNIT[size]), max: format.number(MAX_SIZE) } : { max: MAX_PACKAGES };
    return problem ? (
      <p className="field-error" id={`${id}-problem`}><Icon name="alert" /> <T id={problem} values={limits} /></p>
    ) : null;
  };

  return (
    <>
      <PageHead title={text('request.title')} back lead={<T id="request.lead" />} />
      {(found.length > 0 || refusal) && (
        <div className="alert error" role="alert" ref={alert} tabIndex={-1}>
          <Icon name="alert" />
          <div>
            <strong><T id={refusal ? 'problem.title' : 'request.problem.title'} values={{ count: found.length }} /></strong>
            <p>{refusal ? <ErrorText error={refusal} /> : <T id="request.problem.text" />}</p>
          </div>
        </div>
      )}
      <form className="grid items-start lg:grid-cols-[1fr_320px]" noValidate aria-label={text('request.title')}
        onSubmit={(event) => void send(event)}>
        <div className="stack">
          <section className="card" aria-labelledby="load">
            <div className="row spread"><h2 className="m-0" id="load"><T id="request.load" /></h2><Badge tone=""><T id="request.public" /></Badge></div>
            {form.lines.map((line, index) => (
              <div className="grid grid-cols-2 items-start sm:grid-cols-5" key={index} role="group" aria-label={text('request.size', { number: index + 1 })}>
                {SIZES.map((size) => (
                  <div key={size}>
                    <label htmlFor={`${size}-${index}`}><T id={`request.${size}`} /></label>
                    <input id={`${size}-${index}`} inputMode="decimal" value={line[size]} {...wrong(`${size}-${index}`)}
                      onChange={({ target }) => set({
                        lines: form.lines.map((each, at) => (at === index ? { ...each, [size]: target.value } : each)),
                      })} />
                    {problemText(`${size}-${index}`)}
                  </div>
                ))}
              </div>
            ))}
            <div className="row spread mt-3">
              <div className="row">
                <button className="btn" type="button" onClick={() => set({ lines: [...form.lines, { count: '1', length: '', width: '', height: '', weight: '' }] })}>
                  <T id="request.addSize" />
                </button>
                {form.lines.length > 1 && (
                  <button className="btn" type="button" onClick={() => set({ lines: form.lines.slice(0, -1) })}><T id="request.removeSize" /></button>
                )}
              </div>
              <Load count={count} kilos={weight} />
            </div>
            <div className="grid mt-2">
              {(['origin', 'destination'] as const).map((field) => (
                <div key={field}>
                  <label htmlFor={field}><T id={`request.${field}`} /></label>
                  <select id={field} value={form[field]} {...wrong(field)} onChange={({ target }) => set({ [field]: target.value })}>
                    {PLACES.map((code) => <option key={code} value={code}>{text('request.place', { place: place(code), code })}</option>)}
                  </select>
                  {problemText(field)}
                </div>
              ))}
              <div>
                <label htmlFor="deliverBy"><T id="terms.deliverBy" /></label>
                <input id="deliverBy" type="date" value={form.deliverBy} {...wrong('deliverBy')} onChange={({ target }) => set({ deliverBy: target.value })} />
                {problemText('deliverBy')}
              </div>
              <div>
                <label htmlFor="incoterm"><T id="terms.incoterm" /></label>
                <select id="incoterm" value={form.incoterm} onChange={({ target }) => set({ incoterm: target.value })}>
                  {INCOTERMS.map((code) => <option key={code} value={code}>{text(`incoterm.${code}` as MessageId)}</option>)}
                </select>
              </div>
            </div>
          </section>

          <section className="card" aria-labelledby="inside">
            <div className="row spread"><h2 className="m-0" id="inside"><T id="request.inside" /></h2><Badge tone=""><T id="request.private" /></Badge></div>
            <div className="grid sm:grid-cols-3">
              {contents.map((inside, index) => (
                <div key={index}>
                  <label htmlFor={`contents-${index}`}><T id="request.package" values={{ number: index + 1 }} /></label>
                  <input id={`contents-${index}`} maxLength={200} value={inside} {...wrong(`contents-${index}`)}
                    onChange={({ target }) => set({ contents: Object.assign([...form.contents], { [index]: target.value }) })} />
                  {problemText(`contents-${index}`)}
                </div>
              ))}
            </div>
            <div className="grid">
              <div>
                <label htmlFor="name"><T id="request.deliverTo" /></label>
                <input id="name" maxLength={150} value={form.name} {...wrong('name')} onChange={({ target }) => set({ name: target.value })} />
                {problemText('name')}
              </div>
              <div>
                <label htmlFor="address"><T id="request.address" /></label>
                <textarea id="address" rows={2} maxLength={300} value={form.address} {...wrong('address')} onChange={({ target }) => set({ address: target.value })} />
                {problemText('address')}
              </div>
            </div>
          </section>

          <fieldset className="card m-0">
            <legend className="text-lg">
              <T id="request.who" />
              <Help id="h-who" title="request.who.help">
                <p><T id="request.who.only" /></p>
                <p><T id="request.who.public" /></p>
              </Help>
            </legend>
            <div>
              {forwarders.map(({ id, name, wallet }) => wallet && (
                <label className="choice" key={id}>
                  <input type="checkbox" checked={form.invited.includes(wallet)}
                    onChange={({ target }) => set({
                      invited: target.checked ? [...form.invited, wallet] : form.invited.filter((each) => each !== wallet),
                    })} />
                  <strong>{name}</strong>
                </label>
              ))}
              {problemText('invited')}
            </div>
          </fieldset>

          <section className="card" aria-labelledby="wrong">
            <div className="row spread">
              <h2 className="m-0" id="wrong"><T id="request.wrong" /></h2>
              <Badge tone=""><T id="request.public" /></Badge>
            </div>
            <p><T id="request.wrong.text" values={{
              panel: format.number(panel.length),
              quorum: format.number(DISPUTE.quorum),
              days: (DISPUTE.window * BLOCK_MS) / DAY,
              pct: format.number(DISPUTE.fallback),
            }} /></p>
            <p className="muted text-sm">{format.list(panel.map(nameOf))}</p>
          </section>
        </div>

        <aside className="card lg:sticky lg:top-16" aria-labelledby="summary">
          <h2 id="summary"><T id="request.summary" /></h2>
          <dl className="facts">
            <Fact label="request.fact.load"><Load count={count} kilos={weight} /></Fact>
            <Fact label="request.fact.route"><T id="shipment.route" values={{ from: place(form.origin), to: place(form.destination) }} /></Fact>
            <Fact label="terms.deliverBy">
              {form.deliverBy && format.date(endOfDay(form.deliverBy))}
              {form.deliverBy && height !== undefined && (
                <small><T id="terms.block" values={{ height: format.number(heightAtTime(endOfDay(form.deliverBy), height)) }} /></small>
              )}
            </Fact>
            <Fact label="request.fact.asking"><T id="request.forwarders" values={{ count: form.invited.length }} /></Fact>
            <Fact label="request.fact.payNow"><strong><T id="request.nothing" /></strong><small><T id="request.onlyNetworkFee" /></small></Fact>
          </dl>
          <p className="muted text-sm"><T id="request.whatsPublic" /></p>
          <button className="btn primary block" type="submit" disabled={sending}>
            {sending ? <T id="sign.preparing" /> : <T id="request.send" values={{ count: form.invited.length }} />}
          </button>
        </aside>
      </form>
    </>
  );
}

function Load({ count, kilos }: { count: number; kilos: number }) {
  const { number } = useFormat();
  return (
    <span className="muted text-sm">
      <T id="request.loadText" values={{ count, weight: number(Number.isFinite(kilos) ? kilos : 0) }} />
    </span>
  );
}
