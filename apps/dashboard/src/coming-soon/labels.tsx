import { Tile } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { LoadText, RouteText } from '../ui/terms.tsx';
import { EXAMPLE, PACKAGES, ROUTE } from './example.ts';
import { E, Field, type Screen, Soon } from './parts.tsx';

const SIZES = ['labels.size.a6', 'labels.size.thermal', 'labels.size.a4'] as const;
const UNIT = { count: 1, length_mm: 1200, width_mm: 1000, height_mm: 1500, weight_g: 450_000 };
const ADDRESS = 'Havendijk 9, 5017 AL Tilburg, NL';
const HANDLING: Record<(typeof PACKAGES)[number]['id'], MessageId[]> = {
  'GF-7K2M-P1': ['labels.handling.up', 'labels.handling.fragile'],
  'GF-7K2M-P2': ['labels.handling.up'],
  'GF-7K2M-P3': ['labels.handling.dry'],
};

/** No price, because anyone who handles the package can read it (ADR 0003). */
function Label({ index }: { index: 0 | 1 | 2 }) {
  const { number } = useFormat();
  const text = useText();
  const { id, contents, check } = PACKAGES[index];
  return (
    <div className="print-label label-qr" data-theme="light" role="group" aria-label={text('labels.of', { package: id })}>
      <div>
        {/* Not even a picture of a code: a phone could read one. */}
        <div className="grid size-32 place-items-center border-2 border-dashed p-2 text-center text-xs"><T id="labels.code" /></div>
        <span className="sr-only"><T id="labels.check" /> </span><span className="check">{check}</span>
      </div>
      <div>
        <span className="kind"><T id="labels.kind" /></span>
        <div className="big">{id}</div>
        <strong><T id="labels.count" values={{ number: number(index + 1), total: number(PACKAGES.length) }} /></strong>
        <div>{contents}</div>
        <small><LoadText units={[UNIT]} /></small>
      </div>
      <dl className="label-row grid grid-cols-2 gap-x-3">
        <div><dt><T id="labels.to" /></dt><dd><strong>{EXAMPLE.receiver}</strong><br />{ADDRESS}</dd></div>
        <div><dt><T id="labels.from" /></dt><dd>{EXAMPLE.shipper}</dd></div>
        <div><dt><T id="labels.route" /></dt><dd><RouteText from={ROUTE.from} to={ROUTE.to} /></dd></div>
        <div><dt><T id="labels.next" /></dt><dd>{text(`place.${ROUTE.from}`)}</dd></div>
      </dl>
      <div className="label-row">
        <ul className="handling" aria-label={text('labels.handling')}>{HANDLING[id].map((each) => <li key={each}><T id={each} /></li>)}</ul>
      </div>
    </div>
  );
}

const Print = () => (
  <div className="grid items-start lg:grid-cols-[1fr_1.8fr]">
    <div className="stack">
      <section className="card stack">
        <Field label="labels.size" options={SIZES} />
        <fieldset>
          <legend><T id="labels.which" /></legend>
          {PACKAGES.map(({ id }) => <label key={id} className="choice"><input type="checkbox" defaultChecked /> {id}</label>)}
        </fieldset>
        <Soon id="labels.print" look="primary block" />
        <p className="muted text-sm"><T id="labels.stick" /></p>
      </section>
      <section className="card">
        <h2><T id="labels.help" /></h2>
        <p><T id="labels.help.type" /></p>
        <p><T id="labels.help.safe" /></p>
      </section>
    </div>
    <div className="stack"><Label index={0} /><Label index={1} /><Label index={2} /></div>
  </div>
);

const NotBooked = () => (
  <div className="card empty"><Tile name="box" /><h2><T id="labels.notBooked.title" /></h2><p><E id="labels.notBooked.text" /></p></div>
);

export const LABELS: Screen = {
  title: 'labels.title',
  about: 'labels.about',
  icon: 'box',
  parts: {
    all: { name: 'labels.ready', title: 'labels.title', lead: 'labels.lead', Body: Print },
    'not-booked': { name: 'labels.notBooked', title: 'labels.title', width: 'form', Body: NotBooked },
  },
};
