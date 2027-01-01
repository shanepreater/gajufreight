import type { ReactNode } from 'react';
import { Badge, Fact, Icon } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { T, useText } from '../ui/language.tsx';
import { Cell } from '../ui/table.tsx';
import { BADGE_ENDS, EXAMPLE, INSURANCE_ENDS, gajus } from './example.ts';
import { Field, Go, Notice, type Screen, Soon } from './parts.tsx';

const ADMINS = ['GajuFreight Operations', 'GajuFreight Finance', 'GajuFreight Risk'] as const;
const YOU = 2;
const PROPOSAL_ENDS = new Date(2026, 10, 6, 16, 10).getTime();
const ROUNDS = { from: 3, to: 2 };
const LEAST = gajus(1);
const WHY = 'Most deals settle after one or two.';

const Admin = ({ index }: { index: number }) =>
  index === YOU ? <T id="team.you" values={{ name: ADMINS[index] }} /> : ADMINS[index];

function Settings() {
  const { duration, gaju, number, percent } = useFormat();
  const time = (blocks: number) => <T id="admin.about.time" values={{ time: duration(blocks) }} />;
  const share = (pct: number) => <T id="admin.fee.now" values={{ percent: percent(pct), least: gaju(LEAST) }} />;
  // The values a new platform starts with (platform.aes).
  const settings = [
    { id: 'fee', now: share(1) },
    { id: 'arbiters', now: share(2) },
    { id: 'bookings', now: <T id="admin.bookings.now" /> },
    { id: 'counters', now: number(ROUNDS.from) },
    { id: 'confirm', now: time(480) },
    { id: 'raise', now: time(1_440) },
    { id: 'approve', now: time(3_360) },
  ] as const;
  return (
    <>
      <section className="card">
        <div className="table-wrap">
          <table className="table-rows">
            <thead><tr>{(['setting', 'now', 'does'] as const).map((id) => <th key={id} scope="col"><T id={`admin.column.${id}`} /></th>)}</tr></thead>
            <tbody>
              {settings.map(({ id, now }) => (
                <tr key={id}>
                  <Cell label="admin.column.setting"><strong><T id={`admin.${id}`} /></strong></Cell>
                  <Cell label="admin.column.now">{now}</Cell>
                  <Cell label="admin.column.does"><T id={`admin.${id}.text`} values={{ most: percent(10) }} /></Cell>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <h2><T id="admin.team" /></h2>
        <ul className="scan-list">
          {ADMINS.map((name, index) => (
            <li key={name}><Icon name="shield" /><strong><Admin index={index} /></strong></li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Review() {
  const { deadline } = useFormat();
  return (
    <section className="card stack">
      <h2><T id="admin.review.title" values={ROUNDS} /></h2>
      <dl className="facts">
        <Fact label="admin.review.by">{ADMINS[0]}</Fact>
        <Fact label="charges.why">{WHY}</Fact>
        <Fact label="admin.review.affects"><T id="admin.review.affects.text" values={ROUNDS} /></Fact>
        <Fact label="admin.review.approvals"><T id="admin.review.approvals.text" values={{ count: 1, needed: 2 }} /></Fact>
        <Fact label="admin.review.ends"><T id="terms.about" values={{ time: deadline(PROPOSAL_ENDS) }} /></Fact>
      </dl>
      <p className="irreversible"><T id="admin.review.last" /></p>
      <div><Soon id="admin.review.yes" look="primary" /></div>
      <p className="muted text-sm"><T id="admin.review.against" /></p>
    </section>
  );
}

const Propose = () => (
  <section className="card stack">
    <Field label="admin.column.setting" options={['admin.counters', 'admin.fee', 'admin.arbiters', 'admin.bookings', 'admin.confirm', 'admin.raise', 'admin.approve']} />
    <Field label="admin.propose.value" value="2" />
    <Field label="charges.why" hint="admin.propose.why.hint" value={WHY} rows={2} />
    <Soon id="charges.review" look="primary" />
  </section>
);

const Pause = () => (
  <section className="card stack">
    <dl className="facts">
      {(['stops', 'keeps', 'undo'] as const).map((id) => <Fact key={id} label={`admin.pause.${id}`}><T id={`admin.pause.${id}.text`} /></Fact>)}
    </dl>
    <div><Soon id="admin.pause.send" look="danger" /></div>
  </section>
);

function Remove() {
  return (
    <section className="card stack">
      <fieldset>
        <legend><T id="admin.remove.who" /></legend>
        {ADMINS.map((name, index) => (
          <label key={name} className="choice"><input type="radio" name="admin" defaultChecked={index === 1} /> <Admin index={index} /></label>
        ))}
      </fieldset>
      <Notice tone="warn" icon="alert" title="admin.remove.warn.title"><T id="admin.remove.warn" /></Notice>
      <div><Soon id="charges.review" look="danger" /></div>
    </section>
  );
}

function Companies() {
  const text = useText();
  const waiting = [
    { name: 'Waalhaven Customs Agents', days: 4, ready: true },
    { name: 'Vechtdal Forwarding', days: 3, ready: false },
    { name: EXAMPLE.legalName, days: 1, ready: true },
  ];
  return (
    <section className="card">
      <ul className="scan-list">
        {waiting.map(({ name, days, ready }) => (
          <li key={name} className="flex-wrap">
            <Icon name="file" />
            <span className="grow basis-56">
              <strong>{name}</strong><br />
              <small><T id="admin.companies.waiting" values={{ days }} /></small><br />
              <Badge tone={ready ? 'ok' : 'warn'}><T id={ready ? 'admin.companies.ready' : 'admin.companies.missing'} /></Badge>
            </span>
            {name === EXAMPLE.legalName
              ? <Go to="admin/verify" id="admin.companies.check" name={text('admin.companies.check.of', { name })} />
              : <Soon id="admin.companies.check" name={text('admin.companies.check.of', { name })} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

const ROLES = ['ship', 'forward', 'carry', 'deliver', 'confirm', 'arbitrate'] as const;

const Choice = ({ checked, children }: { checked: boolean; children: ReactNode }) => (
  <label className="choice"><input type="checkbox" defaultChecked={checked} /> <span>{children}</span></label>
);

function Verify() {
  const { date } = useFormat();
  return (
    <section className="card stack">
      <p className="m-0"><strong>{EXAMPLE.legalName}</strong><br />{EXAMPLE.number}</p>
      <fieldset>
        <legend><T id="admin.verify.each" /></legend>
        <Choice checked><T id="join.documents.registration" /></Choice>
        <Choice checked><T id="join.documents.insurance" /> <small><T id="team.documents.ends" values={{ date: date(INSURANCE_ENDS) }} /></small></Choice>
        <Choice checked><T id="join.documents.licence" /></Choice>
      </fieldset>
      <fieldset>
        <legend><T id="admin.verify.as" /></legend>
        {ROLES.map((role) => <Choice key={role} checked={role === 'carry' || role === 'deliver'}><T id={`join.do.${role}`} /></Choice>)}
      </fieldset>
      <p className="muted text-sm"><T id="admin.verify.public" /></p>
      <div className="row">
        <Soon id="admin.verify.yes" values={{ date: date(BADGE_ENDS) }} look="primary" />
        <Soon id="admin.verify.more" />
        <Soon id="admin.verify.no" look="danger" />
      </div>
    </section>
  );
}

const Suspend = () => (
  <section className="card stack">
    <ul>{(['hidden', 'badge', 'carryOn'] as const).map((id) => <li key={id}><T id={`admin.suspend.${id}`} /></li>)}</ul>
    <Field label="admin.suspend.why" hint="admin.suspend.why.hint" value="Your insurance has ended." rows={2} />
    <div><Soon id="admin.suspend.yes" look="danger" /></div>
  </section>
);

/** No admin changes a rule alone (ADR 0005). Checking a company is one admin's decision (ADR 0009). */
export const ADMIN: Screen = {
  title: 'admin.title',
  about: 'admin.about',
  icon: 'lock',
  parts: {
    settings: { name: 'admin.settings', title: 'admin.title', lead: 'admin.lead', action: <Go to="admin/propose" id="admin.propose" />, Body: Settings },
    review: { name: 'admin.review', width: 'form', Body: Review },
    propose: { name: 'admin.propose', lead: 'admin.propose.lead', width: 'form', Body: Propose },
    pause: { name: 'admin.pause', lead: 'admin.pause.lead', width: 'form', Body: Pause },
    remove: { name: 'admin.remove', lead: 'admin.remove.lead', width: 'form', Body: Remove },
    companies: { name: 'admin.companies', width: 'form', Body: Companies },
    verify: { name: 'admin.verify', width: 'form', Body: Verify },
    suspend: { name: 'admin.suspend', title: 'admin.suspend.title', width: 'form', Body: Suspend },
  },
};
