import { Tile } from '../ui/basics.tsx';
import { T } from '../ui/language.tsx';
import type { Screen } from './frame.tsx';
import { E, Field, Soon } from './parts.tsx';

const KINDS = ['wrong', 'idea', 'other'] as const;
const WRITTEN = 'The missing pallet page didn’t say who had it last.';

const Write = () => (
  <div className="card stack max-w-[720px]">
    <fieldset>
      <legend><T id="feedback.kind" /></legend>
      {KINDS.map((kind) => (
        <label key={kind} className="choice">
          <input type="radio" name="kind" defaultChecked={kind === 'wrong'} /> <T id={`feedback.kind.${kind}`} />
        </label>
      ))}
    </fieldset>
    <Field label="feedback.message" value={WRITTEN} rows={4} />
    <Field label="feedback.screenshot" file />
    <label className="choice"><input type="checkbox" /> <T id="feedback.include" /></label>
    <p className="muted text-sm"><T id="feedback.include.hint" /></p>
    <Soon id="feedback.title" look="primary" />
  </div>
);

const Sent = () => (
  <div className="card empty max-w-[720px]"><Tile name="check" tone="success" /><p><E id="feedback.reference" /></p></div>
);

export const FEEDBACK: Screen = {
  title: 'feedback.title',
  about: 'feedback.about',
  icon: 'pen',
  parts: {
    write: { name: 'feedback.write', title: 'feedback.title', lead: 'feedback.lead', Body: Write },
    sent: { name: 'feedback.sent', title: 'feedback.thanks', Body: Sent },
  },
};
