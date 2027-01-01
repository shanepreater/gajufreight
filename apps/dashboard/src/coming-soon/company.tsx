import type { ReactNode } from 'react';
import { Badge, type BadgeTone, Fact, Icon } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { type MessageId, T } from '../ui/language.tsx';
import { Cell } from '../ui/table.tsx';
import { BADGE_ENDS, EXAMPLE, INSURANCE_ENDED, INSURANCE_ENDS, SHIFT_ENDS } from './example.ts';
import type { Screen } from './frame.tsx';
import { E, Go, Soon } from './parts.tsx';

const COLUMNS = ['team.column.name', 'team.column.role', 'team.column.signedIn', 'team.column.action'] as const;
const PEOPLE = [
  { name: EXAMPLE.owner, account: 'ak_3Bh…8Rw', role: 'owner' },
  { name: 'Ruud Janssen', account: 'ak_5Pl…2Mc', role: 'staff' },
  { name: EXAMPLE.member, account: 'ak_9Jb…3Wx', role: 'handler' },
] as const;

/** Who the company is, as its badge says it. */
const Head = ({ tone, id }: { tone: BadgeTone; id: MessageId }) => (
  <div className="row spread">
    <span className="row"><strong>{EXAMPLE.legalName}</strong><Badge tone={tone}><T id={id} /></Badge></span>
    <Go to="join" id="team.edit" />
  </div>
);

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
  const signedIn = {
    owner: <T id="team.signedIn.now" />,
    staff: <T id="team.signedIn.no" />,
    handler: <T id="signIn.account.until" values={{ time: time(SHIFT_ENDS) }} />,
  };
  const action: Record<string, ReactNode> = {
    staff: <Soon id="team.changeRole" />,
    handler: <Go to="company/remove" id="team.remove" />,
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

const Owner = () => (
  <><Head tone="ok" id="team.state.owner" /><Record /><People /><Proof /><Documents /></>
);

/** What the company's state means for it, and one next step. */
function State({ state, ended }: { state: 'checking' | 'rejected' | 'suspended'; ended?: number }) {
  const { date } = useFormat();
  const isWaiting = state === 'checking';
  return (
    <div className={`alert ${isWaiting ? 'info' : 'error'}`}>
      <Icon name={isWaiting ? 'clock' : state === 'suspended' ? 'lock' : 'file'} />
      <div>
        <strong><T id={`team.${state}.title`} /></strong>
        <p><T id={`team.${state}.text`} values={{ date: ended === undefined ? '' : date(ended) }} /></p>
      </div>
      {!isWaiting && <Go to="join/documents" id="team.rejected.action" primary />}
    </div>
  );
}

const Checking = () => (
  <>
    <Head tone="warn" id="team.unverified" />
    <State state="checking" />
    <section className="card">
      <h2><T id="team.people" /></h2>
      <p><T id="team.alone" /></p>
      <Soon id="join.team.copy" icon="copy" />
    </section>
  </>
);
const Rejected = () => <><Head tone="warn" id="team.unverified" /><State state="rejected" ended={INSURANCE_ENDED} /></>;
const Suspended = () => <><Head tone="error" id="team.state.suspended" /><State state="suspended" ended={INSURANCE_ENDS} /><Record /></>;

const Remove = () => (
  <section className="card stack max-w-[720px]">
    <div className="alert warn">
      <Icon name="alert" />
      <div><strong><E id="team.remove.moving" /></strong><p><E id="team.remove.moving.text" /></p></div>
    </div>
    <p><E id="team.remove.now" /></p>
    <p className="irreversible"><T id="team.remove.stays" /></p>
    <div className="row"><Soon id="team.remove.yes" look="danger" /><Go to="company" id="team.remove.no" /></div>
  </section>
);

/** A suspension never stops a shipment that's under way (ADR 0009). */
export const COMPANY: Screen = {
  title: 'team.title',
  about: 'team.about',
  icon: 'shield',
  parts: {
    owner: { name: 'team.state.owner', title: 'team.title', lead: 'team.lead', Body: Owner },
    checking: { name: 'team.state.checking', title: 'team.title', lead: 'team.lead', Body: Checking },
    rejected: { name: 'team.state.rejected', title: 'team.title', lead: 'team.lead', Body: Rejected },
    suspended: { name: 'team.state.suspended', title: 'team.title', lead: 'team.lead', Body: Suspended },
    remove: { name: 'team.state.remove', title: 'team.remove.title', Body: Remove },
  },
};
