import { type ComponentType, Fragment } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { Icon, type IconName, Tile } from '../ui/basics.tsx';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { NotFound } from '../screens/not-found.tsx';
import { COMPANY } from './company.tsx';
import { EXAMPLE } from './example.ts';
import { FEEDBACK } from './feedback.tsx';
import { JOIN } from './join.tsx';
import { COMING_SOON } from './parts.tsx';
import { SIGN_IN } from './sign-in.tsx';

/** One part of a screen: a step, or how it looks in another situation. */
export interface Part { name: MessageId; title?: MessageId; lead?: MessageId; Body: ComponentType }
export interface Screen { title: MessageId; about: MessageId; icon: IconName; parts: Record<string, Part> }

/** Every designed screen that doesn't work yet (#217). When one is built for real, it leaves this list. */
export const SCREENS: Record<string, Screen> = {
  'sign-in': SIGN_IN,
  join: JOIN,
  company: COMPANY,
  feedback: FEEDBACK,
};

export function ComingSoon() {
  const text = useText();
  return (
    <>
      <PageHead title={text('soon.title')} back lead={<T id="soon.lead" />} />
      <ul className="queue card p-0">
        {Object.entries(SCREENS).map(([path, { title, about, icon }]) => (
          <li key={path}>
            <Tile name={icon} />
            <div><strong id={path}><T id={title} /></strong><p className="muted text-sm"><T id={about} /></p></div>
            <span />
            <Link className="btn" to={`${COMING_SOON}/${path}`} id={`${path}-look`}
              aria-labelledby={`${path}-look ${path}`}><T id="soon.look" /></Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Preview() {
  const { screen: path = '', part = '' } = useParams();
  const text = useText();
  const parts = Object.hasOwn(SCREENS, path) ? Object.entries(SCREENS[path]?.parts ?? {}) : [];
  const shown = (part ? parts.find(([key]) => key === part) : parts[0])?.[1];
  if (!shown) return <NotFound />;
  const { title, lead, name, Body } = shown;
  return (
    <Fragment key={name}>
      <PageHead title={text(title ?? name, EXAMPLE)} back={{ to: COMING_SOON, title: 'soon.title' }}
        lead={lead && <T id={lead} values={EXAMPLE} />} />
      <p className="alert warn"><Icon name="clock" /> <span><strong><T id="soon.title" /></strong><br /><T id="soon.example" /></span></p>
      <nav className="app-nav flex-wrap" aria-label={text('soon.parts')}>
        {parts.map(([key, each], index) => (
          <NavLink key={key} end to={`${COMING_SOON}/${path}${index ? `/${key}` : ''}`}><T id={each.name} /></NavLink>
        ))}
      </nav>
      {/* The browser refuses every control in here, so nothing can look live. */}
      <fieldset className="stack mx-0 mb-0 mt-4 border-0 p-0" disabled aria-label={text('soon.title')}><Body /></fieldset>
    </Fragment>
  );
}
