import { Fragment } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { Badge, Tile } from '../ui/basics.tsx';
import { T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { NotFound } from '../screens/not-found.tsx';
import { ADMIN } from './admin.tsx';
import { CHARGES } from './charges.tsx';
import { COMPANY } from './company.tsx';
import { COUNTER } from './counter.tsx';
import { DISPUTE } from './dispute.tsx';
import { EXAMPLE } from './example.ts';
import { FEEDBACK } from './feedback.tsx';
import { JOIN } from './join.tsx';
import { JOB } from './job.tsx';
import { LABELS } from './labels.tsx';
import { LEGS } from './legs.tsx';
import { COMING_SOON, E, Notice, type Screen } from './parts.tsx';
import { REFUND } from './refund.tsx';
import { SIGN_IN } from './sign-in.tsx';

/** Every designed screen that doesn't work yet (#217). When one is built for real, it leaves this list. */
export const SCREENS: Record<string, Screen> = {
  'sign-in': SIGN_IN,
  join: JOIN,
  company: COMPANY,
  counter: COUNTER,
  labels: LABELS,
  charges: CHARGES,
  dispute: DISPUTE,
  refund: REFUND,
  legs: LEGS,
  job: JOB,
  admin: ADMIN,
  feedback: FEEDBACK,
};

const WIDTH = { form: 'max-w-[720px]', phone: 'max-w-[390px]' };

export function ComingSoon() {
  const text = useText();
  return (
    <>
      <PageHead title={text('soon.title')} back lead={<T id="soon.lead" />} />
      <ul className="queue card p-0">
        {Object.entries(SCREENS).map(([path, { title, about, icon, parts }]) => (
          <li key={path}>
            <Tile name={icon} />
            <div><strong id={path}><T id={title} /></strong><p className="muted text-sm"><T id={about} /></p></div>
            <span />
            <Link className="btn" to={`${COMING_SOON}/${path}/${Object.keys(parts)[0]}`} id={`${path}-look`}
              aria-labelledby={`${path}-look ${path}`}><T id="soon.look" /></Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Preview() {
  const { screen = '', part = '' } = useParams();
  const text = useText();
  const parts = Object.hasOwn(SCREENS, screen) ? Object.entries(SCREENS[screen]?.parts ?? {}) : [];
  const shown = parts.find(([key]) => key === part)?.[1];
  if (!shown) return <NotFound />;
  const { name, title: id = name, lead, badge, action, width, Body } = shown;
  const title = text(id, EXAMPLE);
  return (
    <Fragment key={part}>
      <PageHead title={title} tab={text('soon.tab', { title })} back={{ to: COMING_SOON, title: 'soon.title' }}
        badge={badge && <Badge tone={badge.tone}><T id={badge.id} /></Badge>} lead={lead && <E id={lead} />}>
        {action}
      </PageHead>
      <Notice tone="warn" icon="clock" title="soon.title"><T id="soon.example" /></Notice>
      <nav className="app-nav flex-wrap" aria-label={text('soon.parts')}>
        {parts.map(([key, each]) => (
          <NavLink key={key} to={`${COMING_SOON}/${screen}/${key}`}><T id={each.name} /></NavLink>
        ))}
      </nav>
      {/* The browser refuses every control in here, so nothing can look live. */}
      <fieldset className={`stack mx-0 mb-0 mt-4 border-0 p-0 ${width ? WIDTH[width] : ''}`} disabled aria-label={text('soon.title')}><Body /></fieldset>
      {/* Stays in view down a long page, so no picture of one can pass for the real thing. */}
      <p className="soon-marker" aria-hidden="true"><T id="soon.marker" /></p>
    </Fragment>
  );
}
