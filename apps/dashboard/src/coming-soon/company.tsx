import type { ReactNode } from 'react';
import { Badge, Fact, Icon } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { T, useText } from '../ui/language.tsx';
import { Cell } from '../ui/table.tsx';
import { BADGE_ENDS, EXAMPLE, INSURANCE_ENDED, INSURANCE_ENDS, SHIFT_ENDS } from './example.ts';
import { E, Go, Notice, type Screen, Soon } from './parts.tsx';

const COLUMNS = ['team.column.name', 'team.column.role', 'team.column.signedIn', 'team.column.action'] as const;
const STAFF = 'Ruud Janssen';
const PEOPLE = [
  { name: EXAMPLE.owner, account: 'ak_3Bh…8Rw', role: 'owner' },
  { name: STAFF, account: 'ak_5Pl…2Mc', role: 'staff' },
  { name: EXAMPLE.member, account: 'ak_9Jb…3Wx', role: 'handler' },
] as const;

const edit = <Go to="join/company" id="team.edit" />;

function Record() {
  const { number, percent } = useFormat();
  return (
    <section className="card" aria-labelledby="record">
      <h2 id="record"><T id="team.record" /></h2>
      <dl className="sums">
        <div><dt><T id="team.record.shipments" /></dt><dd>{number(46)}</dd></div>
        <div><dt><T id="team.record.onTime" /></dt><dd>{percent(98)}</dd></div>
        <div><dt><T id="team.record.disputes" /></dt><dd>{number(1)}</dd></div>
      </dl>
      <p className="muted mt-3 mb-0 text-sm">
        <T id="team.record.text" values={{ yours: percent(70), theirs: percent(30) }} />
      </p>
    </section>
  );
}

function People() {
  const { time } = useFormat();
  const text = useText();
  const signedIn = {
    owner: <T id="team.signedIn.now" />,
    staff: <T id="team.signedIn.no" />,
    handler: <T id="signIn.account.until" values={{ time: time(SHIFT_ENDS) }} />,
  };
  const action: Record<string, ReactNode> = {
    staff: <Soon id="team.changeRole" name={text('team.changeRole.of', { name: STAFF })} />,
    handler: <Go to="company/remove" id="team.remove" look="danger" name={text('team.remove.yes', EXAMPLE)} />,
  };
  return (
    <section className="card" aria-labelledby="people">
      <div className="row spread"><h2 className="m-0" id="people"><T id="team.people" /></h2><Soon id="join.team.copy" icon="copy" /></div>
      <div className="table-wrap">
        <table className="table-rows">
          <thead><tr>{COLUMNS.map((id) => <th key={id} scope="col"><T id={id} /></th>)}</tr></thead>
          <tbody>
            {PEOPLE.map(({ name, account, role }) => (
              <tr key={name}>
                <Cell label="team.column.name">
                  <strong>{role === 'owner' ? <T id="team.you" values={{ name }} /> : name}</strong><br />
                  <span className="mono text-sm">{account}</span>
                </Cell>
                <Cell label="team.column.role"><T id={`team.role.${role}`} /><br /><small><T id={`team.role.${role}.text`} /></small></Cell>
                <Cell label="team.column.signedIn">{signedIn[role]}</Cell>
                <Cell label="team.column.action">{action[role]}</Cell>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Proof() {
  const { date } = useFormat();
  return (
    <section className="card" aria-labelledby="badge">
      <h2 id="badge"><T id="team.badge" /></h2>
      <p><T id="team.badge.text" /></p>
      <dl className="facts">
        <Fact label="team.badge.as"><T id="team.badge.roles" /></Fact>
        <Fact label="team.badge.until">{date(BADGE_ENDS)}</Fact>
        <Fact label="team.badge.prove"><E id="team.badge.prove.text" /></Fact>
      </dl>
      <details className="my-3">
        <summary><T id="team.badge.help" /></summary>
        <p><T id="team.badge.help.hidden" /></p>
        <p><T id="team.badge.help.share" /></p>
      </details>
      <Soon id="team.badge.copy" icon="copy" />
    </section>
  );
}

function Documents() {
  const { date } = useFormat();
  const documents = [
    { id: 'join.documents.registration', about: EXAMPLE.number },
    { id: 'join.documents.insurance', about: <T id="team.documents.ends" values={{ date: date(INSURANCE_ENDS) }} /> },
    { id: 'join.documents.licence', about: 'NIWO' },
  ] as const;
  return (
    <section className="card" aria-labelledby="documents">
      <h2 id="documents"><T id="team.documents" /></h2>
      <ul className="scan-list">
        {documents.map(({ id, about }) => (
          <li key={id}>
            <Icon name="file" />
            <span className="grow"><strong><T id={id} /></strong><br />{about}</span>
            <Badge tone="ok"><T id="team.documents.checked" /></Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}

const Owner = () => <><Record /><People /><Proof /><Documents /></>;

const Checking = () => (
  <>
    <Notice tone="info" icon="clock" title="team.checking.title"><T id="team.checking.text" /></Notice>
    <section className="card">
      <h2><T id="team.people" /></h2>
      <p><T id="team.alone" /></p>
      <Soon id="join.team.copy" icon="copy" />
    </section>
  </>
);

function Rejected() {
  const { date } = useFormat();
  return (
    <Notice tone="error" icon="file" title="team.rejected.title"
      action={<Go to="join/documents" id="team.rejected.action" look="primary" />}>
      <T id="team.rejected.text" values={{ date: date(INSURANCE_ENDED) }} />
    </Notice>
  );
}

function Suspended() {
  const { date } = useFormat();
  return (
    <>
      <Notice tone="error" icon="lock" title="team.suspended.title"
        action={<Go to="join/documents" id="team.suspended.action" look="primary" />}>
        <T id="team.suspended.text" values={{ date: date(INSURANCE_ENDS) }} />
      </Notice>
      <Record />
    </>
  );
}

const Remove = () => (
  <section className="card stack">
    <Notice tone="warn" icon="alert" title="team.remove.moving"><E id="team.remove.moving.text" /></Notice>
    <p><E id="team.remove.now" /></p>
    <p className="irreversible"><T id="team.remove.stays" /></p>
    <div className="row"><Soon id="team.remove.yes" look="danger" /><Go to="company/owner" id="team.remove.no" /></div>
  </section>
);

const COMMON = { title: 'team.title', lead: 'team.lead', action: edit } as const;

/** A suspension never stops a shipment that's under way (ADR 0009). */
export const COMPANY: Screen = {
  title: 'team.title',
  about: 'team.about',
  icon: 'shield',
  parts: {
    owner: { name: 'team.state.owner', ...COMMON, badge: { tone: 'ok', id: 'team.state.owner' }, Body: Owner },
    checking: { name: 'team.state.checking', ...COMMON, badge: { tone: 'warn', id: 'team.unverified' }, Body: Checking },
    rejected: { name: 'team.state.rejected', ...COMMON, badge: { tone: 'warn', id: 'team.unverified' }, Body: Rejected },
    suspended: { name: 'team.state.suspended', ...COMMON, badge: { tone: 'error', id: 'team.state.suspended' }, Body: Suspended },
    remove: { name: 'team.state.remove', title: 'team.remove.title', width: 'form', Body: Remove },
  },
};
