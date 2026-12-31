import { type FormEvent, useRef, useState } from 'react';
import { mode } from '#mode';
import { useFees } from '../api/client.ts';
import type { Shipment } from '../api/schemas.ts';
import { ErrorText, Fact, Help, Icon, Refusal } from '../ui/basics.tsx';
import { placeId, useCast } from '../ui/company.tsx';
import { endOfDay, heightAtTime, isoDay, timeOfHeight, useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { feeOn, sharesOf, stakeOn } from '../ui/shipment.ts';
import { DisputeRules, LoadText, RouteText } from '../ui/terms.tsx';
import { GoodsFacts } from './goods.tsx';
import { FeeText } from './sign-facts.tsx';
import { useSend } from './sign-step.ts';

const DAY = 86_400_000;
const START: Record<number, string> = { 0: '20', 1: '30' }; // the approved stages, in percent

export interface QuoteForm {
  price: string;
  deliverBy: string;
  validUntil: string;
  stages: { location: string; pct: string }[];
  delivery: string;
}
type Problems = Partial<Record<string, MessageId>>;

const shareOf = (typed: string) => {
  const plain = typed.normalize('NFKC').trim();
  return /^\d{1,3}$/.test(plain) ? Number(plain) : NaN;
};

/** What to fix. `latest` is the last day the shipper accepts, if it set one. */
export function problemsInQuote(form: QuoteForm, price: bigint | null, latest: string | null, now: number): Problems {
  const found: Problems = {};
  if (price === null) found.price = 'quote.problem.price';
  if (!(form.deliverBy > isoDay(now))) found.deliverBy = 'request.problem.deliverBy';
  else if (latest !== null && form.deliverBy > latest) found.deliverBy = 'quote.problem.late';
  if (!(form.validUntil > isoDay(now))) found.validUntil = 'request.problem.deliverBy';
  else if (form.validUntil > form.deliverBy) found.validUntil = 'quote.problem.validUntil';
  let total = 0;
  form.stages.forEach(({ location, pct }, index) => {
    const share = shareOf(pct);
    if (!(share >= 1 && share <= 100)) found[`pct-${index}`] = 'quote.problem.share';
    else if ((total += share) > 100) found[`pct-${index}`] = 'quote.problem.total';
    if (form.stages.findIndex((stage) => stage.location === location) < index) found[`location-${index}`] = 'quote.problem.place';
  });
  return found;
}

/** The forwarder's price, stages and date. The fee is worked out as the price is typed. */
export function QuoteFormPage({ shipment, height }: { shipment: Shipment; height: number }) {
  const { me, companies, nameOf } = useCast();
  const text = useText();
  const format = useFormat();
  const fees = useFees(shipment.id);
  const { send, sending, refusal } = useSend();
  const alert = useRef<HTMLDivElement>(null);
  const [problems, setProblems] = useState<Problems>({});
  const at = (kind: 'port' | 'delivery') =>
    companies.flatMap(({ kinds, wallet, place, name }) => (kinds.includes(kind) && wallet && place ? [{ wallet, place, name }] : []));
  const { deliver_by: last, origin } = shipment.consignment;
  // The API lists companies by name; the goods are scanned at the origin first.
  const ports = at('port').sort((a, b) => Number(b.place === origin) - Number(a.place === origin));
  const drivers = at('delivery');
  const latest = last === null ? null : isoDay(timeOfHeight(last, height));
  const [form, setForm] = useState<QuoteForm>(() => {
    const now = Date.now();
    const sooner = last === null ? now + 35 * DAY : timeOfHeight(last, height) - 2 * DAY;
    return {
      price: mode.practice ? '3000' : '3', // testnet wallets hold little
      deliverBy: isoDay(Math.max(sooner, now + DAY)),
      validUntil: isoDay(now + 2 * DAY),
      stages: ports.slice(0, 2).map(({ place }, index) => ({ location: place, pct: START[index] ?? '' })),
      delivery: drivers[0]?.wallet ?? '',
    };
  });
  const set = (change: Partial<QuoteForm>) => setForm((before) => ({ ...before, ...change }));
  const setStage = (index: number, change: Partial<QuoteForm['stages'][number]>) =>
    set({ stages: form.stages.map((stage, which) => (which === index ? { ...stage, ...change } : stage)) });

  const price = format.typedGaju(form.price);
  const schedule = form.stages.map(({ location, pct }) => ({ location, pct: shareOf(pct) }));
  const total = schedule.reduce((sum, { pct }) => sum + pct, 0);
  const shares = price !== null && total <= 100 ? sharesOf(price, schedule) : null; // not while a share is unreadable
  const amountAt = (index: number) => { const share = shares?.[index]; return share ? format.gaju(share.amount) : '–'; };
  const rest = total <= 100 ? text('quote.rest', { pct: format.number(100 - total) }) : '–';
  const unused = ports.find(({ place }) => !form.stages.some(({ location }) => location === place));
  const shipper = nameOf(shipment.shipper);
  const asked = shipment.offers.find(({ forwarder }) => forwarder === me.wallet)?.countered_price ?? null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const wrong = problemsInQuote(form, price, latest, Date.now());
    setProblems(wrong);
    if (price === null || Object.keys(wrong).length > 0) {
      requestAnimationFrame(() => alert.current?.focus());
      return;
    }
    // The shipper's own block for its own last day: a rounded one could be just past it.
    const deadline = last !== null && form.deliverBy === latest ? last : heightAtTime(endOfDay(form.deliverBy), height);
    const confirming = form.stages.flatMap(({ location }) => ports.find(({ place }) => place === location)?.wallet ?? []);
    const attestors = [...new Set([...confirming, form.delivery])];
    void send({
      kind: 'quote', shipment, forwarder: me.wallet,
      terms: { price, schedule: schedule.map((stage) => ({ ...stage, paid: false })), deadline, attestors, replace: null },
      body: {
        signer: me.wallet, price: price.toString(), schedule, deadline, attestors,
        valid_until: heightAtTime(endOfDay(form.validUntil), height),
      },
    });
  };

  const wrong = (id: string) => ({
    'aria-invalid': problems[id] ? true : undefined,
    'aria-describedby': problems[id] ? `${id}-problem` : undefined,
  });
  const problemText = (id: string) => {
    const problem = problems[id];
    return problem ? (
      <p className="field-error" id={`${id}-problem`}>
        <Icon name="alert" /> <T id={problem} values={{ date: latest ? format.date(endOfDay(latest)) : '' }} />
      </p>
    ) : null;
  };
  const found = Object.keys(problems).length;

  return (
    <>
      <PageHead title={text('quote.title', { shipper })} back
        lead={<T id="shipment.ref" values={{
          code: shipment.code, route: <RouteText from={shipment.consignment.origin} to={shipment.consignment.destination} />,
        }} />} />
      {found > 0 && (
        <div className="alert error" role="alert" ref={alert} tabIndex={-1}>
          <Icon name="alert" />
          <div><strong><T id="request.problem.title" values={{ count: found }} /></strong><p><T id="request.problem.text" /></p></div>
        </div>
      )}
      {refusal && <Refusal error={refusal} />}
      {asked !== null && <p className="alert info"><T id="quote.countered" values={{ shipper, amount: format.gaju(asked) }} /></p>}
      <div className="grid items-start lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <form className="stack" noValidate aria-label={text('quote.form')} onSubmit={submit}>
          <section className="card" aria-labelledby="price-title">
            <h2 id="price-title"><T id="quote.price.title" /></h2>
            <div className="grid items-start sm:grid-cols-3">
              <div>
                <label htmlFor="price"><T id="quote.price" /></label>
                <input id="price" inputMode="decimal" autoComplete="off" value={form.price} {...wrong('price')}
                  onChange={({ target }) => set({ price: target.value })} />
                {problemText('price')}
              </div>
              {(['deliverBy', 'validUntil'] as const).map((field) => (
                <div key={field}>
                  <label htmlFor={field}><T id={`terms.${field}`} /></label>
                  <input id={field} type="date" value={form[field]} {...wrong(field)} onChange={({ target }) => set({ [field]: target.value })} />
                  {problemText(field)}
                </div>
              ))}
            </div>
            <div className="mt-3" aria-live="polite">
              {price === null ? <p className="muted m-0"><T id="quote.fee.enter" /></p>
                : fees.data ? (
                  <>
                    <p className="m-0"><T id="quote.fee" values={{ price: format.gaju(price), amount: format.gaju(stakeOn(price, fees.data)) }} /></p>
                    <p className="muted m-0 text-sm">
                      <FeeText price={price} fee={{
                        amount: feeOn(price, fees.data), rate_bps: fees.data.fee_bps, minimum: fees.data.min_fee,
                      }} />
                    </p>
                  </>
                ) : fees.error ? (
                  <p className="m-0">
                    <T id="quote.fee.unknown" /> <ErrorText error={fees.error} /> <TryAgain retry={() => void fees.refetch()} />
                  </p>
                ) : <p className="muted m-0"><T id="quote.fee.loading" /></p>}
            </div>
          </section>

          <section className="card" aria-labelledby="stages">
            <h2 id="stages">
              <T id="quote.stages" />
              <Help id="h-stages" title="quote.stages">
                <p><T id="quote.stages.help" /></p>
                <p><T id="quote.stages.never" /></p>
              </Help>
            </h2>
            <div className="table-wrap">
              <table className="table-rows">
                <thead>
                  <tr>{(['quote.when', 'quote.confirmedBy', 'quote.share', 'quote.amount'] as const).map((id) =>
                    <th key={id} scope="col"><T id={id} /></th>)}<th scope="col"><span className="sr-only"><T id="quote.remove" /></span></th></tr>
                </thead>
                <tbody>
                  {form.stages.map(({ location, pct }, index) => (
                    <tr key={index}>
                      <td data-label={text('quote.when')}>
                        <div className="sm:min-w-44">
                          <label className="sr-only" htmlFor={`location-${index}`}><T id="quote.stage.when" values={{ number: index + 1 }} /></label>
                          <select id={`location-${index}`} value={location} {...wrong(`location-${index}`)}
                            onChange={({ target }) => setStage(index, { location: target.value })}>
                            {ports.map(({ place }) => (
                              <option key={place} value={place}>{text('payment.stage', { place: text(placeId(place), { code: place }) })}</option>
                            ))}
                          </select>
                          {problemText(`location-${index}`)}
                        </div>
                      </td>
                      <td data-label={text('quote.confirmedBy')}><div>{ports.find(({ place }) => place === location)?.name}</div></td>
                      <td data-label={text('quote.share')}>
                        <div className="sm:max-w-32">
                          <label className="sr-only" htmlFor={`pct-${index}`}><T id="quote.stage.share" values={{ number: index + 1 }} /></label>
                          <input id={`pct-${index}`} inputMode="numeric" value={pct} {...wrong(`pct-${index}`)}
                            onChange={({ target }) => setStage(index, { pct: target.value })} />
                          {problemText(`pct-${index}`)}
                        </div>
                      </td>
                      <td data-label={text('quote.amount')}><div className="amount font-bold">{amountAt(index)}</div></td>
                      <td>
                        <button className="btn" type="button" aria-label={text('quote.stage.remove', { number: index + 1 })}
                          onClick={() => set({ stages: form.stages.filter((_, which) => which !== index) })}><T id="quote.remove" /></button>
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td data-label={text('quote.when')}><div><T id="payment.onDelivery" /></div></td>
                    <td data-label={text('quote.confirmedBy')}>
                      <div className="sm:min-w-52">
                        <label className="sr-only" htmlFor="delivery"><T id="quote.delivery" /></label>
                        <select id="delivery" value={form.delivery} onChange={({ target }) => set({ delivery: target.value })}>
                          {drivers.map(({ wallet, name }) => <option key={wallet} value={wallet}>{name}</option>)}
                        </select>
                      </div>
                    </td>
                    <td data-label={text('quote.share')}>
                      <div>{rest}</div>
                    </td>
                    <td data-label={text('quote.amount')}><div className="amount font-bold">{amountAt(form.stages.length)}</div></td>
                    <td><div /></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="row spread mt-3">
              {unused ? (
                <button className="btn" type="button" onClick={() => set({ stages: [...form.stages, { location: unused.place, pct: '' }] })}>
                  <T id="quote.addStage" />
                </button>
              ) : <span />}
              {price !== null && shares && <span><T id="quote.addsUp" values={{ price: format.gaju(price) }} /></span>}
            </div>
          </section>

          <section className="card stack">
            <p className="irreversible m-0"><T id="quote.public" /></p>
            <button className="btn primary" type="submit" disabled={sending}>
              {sending ? <T id="sign.preparing" /> : price === null ? <T id="quote.send" />
                : <T id="quote.sendPrice" values={{ price: format.gaju(price) }} />}
            </button>
          </section>
        </form>

        <section className="card lg:sticky lg:top-16" aria-labelledby="asked">
          <h2 id="asked"><T id="quote.asked" values={{ shipper }} /></h2>
          <dl className="facts">
            <Fact label="request.fact.load"><LoadText units={shipment.consignment.units} /></Fact>
            <GoodsFacts id={shipment.id} />
            <Fact label="request.fact.route">
              <RouteText from={shipment.consignment.origin} to={shipment.consignment.destination} /> <small>{shipment.consignment.incoterm}</small>
            </Fact>
            {latest !== null && last !== null && (
              <Fact label="quote.neededBy">
                {format.date(endOfDay(latest))} <small><T id="terms.block" values={{ height: format.number(last) }} /></small>
              </Fact>
            )}
            <Fact label="terms.dispute"><DisputeRules dispute={shipment.dispute} /></Fact>
          </dl>
        </section>
      </div>
    </>
  );
}

const TryAgain = ({ retry }: { retry: () => void }) =>
  <button className="btn" type="button" onClick={retry}><T id="action.tryAgain" /></button>;
