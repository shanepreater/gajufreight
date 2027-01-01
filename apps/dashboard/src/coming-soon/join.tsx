import type { ReactNode } from 'react';
import { Icon, type IconName } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T } from '../ui/language.tsx';
import { EXAMPLE, INSURANCE_ENDS } from './example.ts';
import { Field, Go, type Screen, Soon, WalletBox } from './parts.tsx';

const WORK = ['ship', 'forward', 'carry', 'deliver', 'confirm', 'arbitrate'] as const;
const CHOSEN: readonly string[] = ['carry', 'deliver'];

/** One step of four, and the way on and back. */
const Step = ({ back, next, children }: { back?: string; next?: string; children: ReactNode }) => (
  <>
    {children}
    <div className="row">
      {back && <Go to={`join/${back}`} id="join.back" />}
      {next ? <Go to={`join/${next}`} id="join.next" look="primary" /> : <Soon id="join.team.send" look="primary" />}
    </div>
  </>
);

const Company = () => (
  <Step next="wallet">
    <section className="card stack">
      <fieldset>
        <legend><T id="join.do" /></legend>
        {WORK.map((each) => (
          <label key={each} className="choice items-start py-2">
            <input type="checkbox" className="mt-1.5" defaultChecked={CHOSEN.includes(each)} />
            <span><strong><T id={`join.do.${each}`} /></strong><br /><small><T id={`join.do.${each}.text`} /></small></span>
          </label>
        ))}
      </fieldset>
      <div className="grid">
        <Field label="join.name" value={EXAMPLE.legalName} />
        <Field label="join.number" value={EXAMPLE.number} />
      </div>
      <Field label="join.area" hint="join.area.hint" value={EXAMPLE.area} />
      <div className="grid">
        <Field label="join.capacity" value="14 lorries, 26 pallets each" />
        <Field label="join.certificates" value="AEO, NIWO" />
      </div>
      <Field label="join.contact" hint="join.contact.hint" value="planning@kempen-cargo.example" />
    </section>
  </Step>
);

const Wallet = () => (
  <Step back="company" next="documents">
    <section className="card stack">
      <WalletBox />
      <p className="muted text-sm"><T id="join.wallet.free" /> <T id="join.wallet.backup" /></p>
    </section>
  </Step>
);

function Documents() {
  const { date } = useFormat();
  return (
    <Step back="wallet" next="team">
      <section className="card stack">
        <Field label="join.documents.registration" file />
        <Field label="join.documents.insurance" file />
        <Field label="join.documents.licence" hint="join.documents.licence.hint" file />
        <Field label="join.documents.ends" hint="join.documents.ends.hint" value={date(INSURANCE_ENDS)} />
      </section>
    </Step>
  );
}

const Team = () => (
  <Step back="documents">
    <section className="card stack">
      <Field label="join.team.link" hint="join.team.link.hint" value="gajufreight://join/kempen-cargo/…" rows={2} />
      <Soon id="join.team.copy" icon="copy" />
    </section>
  </Step>
);

const MEANWHILE: { id: 'work' | 'team' | 'search'; icon: IconName }[] =
  [{ id: 'work', icon: 'check' }, { id: 'team', icon: 'check' }, { id: 'search', icon: 'clock' }];

const Sent = () => (
  <section className="card">
    <h2><T id="join.sent.meanwhile" /></h2>
    <ul className="scan-list">
      {MEANWHILE.map(({ id, icon }) => (
        <li key={id}>
          <Icon name={icon} />
          <span className="grow"><strong><T id={`join.sent.${id}`} /></strong><br /><T id={`join.sent.${id}.text` satisfies MessageId} /></span>
        </li>
      ))}
    </ul>
    <div className="mt-3"><Go to="company/checking" id="join.sent.go" look="primary" /></div>
  </section>
);

const Invited = () => (
  <>
    <section className="card stack">
      <Field label="join.invited.name" hint="join.invited.name.hint" value={EXAMPLE.member} />
    </section>
    <WalletBox />
    <p className="muted text-sm"><T id="join.invited.own" /></p>
  </>
);

/** Companies live in the app, not on the chain; the only signature is the owner's (ADR 0009). */
export const JOIN: Screen = {
  title: 'join.title',
  about: 'join.about',
  icon: 'pen',
  parts: {
    company: { name: 'join.step.company', title: 'join.company.title', lead: 'join.company.lead', width: 'form', Body: Company },
    wallet: { name: 'join.step.wallet', title: 'join.wallet.title', lead: 'join.wallet.lead', width: 'form', Body: Wallet },
    documents: { name: 'join.step.documents', title: 'join.documents.title', lead: 'join.documents.lead', width: 'form', Body: Documents },
    team: { name: 'join.step.team', title: 'join.team.title', lead: 'join.team.lead', width: 'form', Body: Team },
    sent: { name: 'join.step.sent', lead: 'join.sent.lead', width: 'form', Body: Sent },
    invited: { name: 'join.step.invited', title: 'join.invited.title', lead: 'join.invited.lead', width: 'form', Body: Invited },
  },
};
