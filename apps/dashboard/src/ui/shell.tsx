import { type ReactNode, useEffect, useRef } from 'react';
import { Link, NavLink } from 'react-router';
import { mode } from '#mode';
import darkLogo from '../../../../docs/brand/logo/logo-horizontal-dark.svg';
import logo from '../../../../docs/brand/logo/logo-horizontal.svg';
import { useShipments } from '../api/client.ts';
import { Badge, Icon, isStillReading } from './basics.tsx';
import { useCast } from './company.tsx';
import { useFormat } from './format.ts';
import { LANGUAGES, type Language, type MessageId, T, useLanguage, useText } from './language.tsx';

const APP = 'GajuFreight'; // a name, the same in every language

/** Works before the companies have loaded, so a person can always change language. */
export function Shell({ children, company }: { children: ReactNode; company?: ReactNode }) {
  const text = useText();
  return (
    <>
      <a className="btn primary sr-only focus:not-sr-only" href="#main"><T id="nav.skip" /></a>
      <mode.Banner />
      <header className="app-head">
        <Link className="brand" to="/">
          <img className="on-light" src={logo} alt={APP} />
          <img className="on-dark" src={darkLogo} alt="" />
        </Link>
        {!mode.practice && <span className="env"><T id="env.testnet" /></span>}
        <nav className="app-nav" aria-label={text('nav.main')}>
          <NavLink to="/" end><T id="shipments.title" /></NavLink>
          {company && <RequestLink />}
        </nav>
        <div className="row min-w-0">
          {company}
          <LanguagePicker />
        </div>
      </header>
      <main id="main" className="stack">{children}</main>
      {company && <Footer />}
    </>
  );
}

const RequestLink = () =>
  useCast().me.role === 'shipper' && <NavLink to="/request-quotes"><T id="request.title" /></NavLink>;

export function CompanyPicker() {
  const { me, players, become } = useCast();
  const text = useText();
  return (
    <select className="mt-0 w-auto max-w-full min-w-0" aria-label={text('company.picker')} value={me.id}
      onChange={(event) => become(event.target.value)}>
      {players.map(({ id, name, role }) => (
        <option key={id} value={id}>
          {text('company.option', { name, role: text(`role.${role}`) })}
        </option>
      ))}
    </select>
  );
}

function LanguagePicker() {
  const [language, choose] = useLanguage();
  const text = useText();
  return (
    <select className="mt-0 w-auto max-w-full min-w-0" aria-label={text('language.picker')} value={language}
      onChange={(event) => choose(event.target.value as Language)}>
      {Object.entries(LANGUAGES).map(([tag, { name }]) => (
        <option key={tag} value={tag} lang={tag}>{name}</option>
      ))}
    </select>
  );
}

function Footer() {
  const { data, error } = useShipments();
  const format = useFormat();
  const behind = isStillReading(error) || (!data && !error) || (data && data.read_to < data.height);
  const [tone, sync] = behind
    ? (['pending', 'sync.behind'] as const)
    : error ? (['warn', 'sync.lost'] as const) : (['ok', 'sync.ok'] as const);
  return (
    <footer className="app-foot">
      <span className="row">
        <T id={mode.practice ? 'footer.practice' : 'footer.testnet'} />
        <Badge tone={tone}><T id={sync} /></Badge>
      </span>
      {data && <span><T id="footer.block" values={{ height: format.number(data.height) }} /></span>}
    </footer>
  );
}

interface PageHeadProps {
  title: string;
  back?: boolean;
  badge?: ReactNode;
  lead?: ReactNode;
  children?: ReactNode;
}

/** Names the page, in the tab too, and moves focus to it after a link is followed. */
export function PageHead({ title, back, badge, lead, children }: PageHeadProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if ((window.history.state as { idx?: number } | null)?.idx) heading.current?.focus();
  }, []);
  const text = useText();
  const app: MessageId = mode.practice ? 'tab.practice' : 'tab.live';
  return (
    <>
      <title>{text(app, { page: title })}</title>
      {back && (
        <Link className="crumb" to="/"><Icon name="back" /> <T id="shipments.title" /></Link>
      )}
      <div className="page-head">
        <div>
          <div className="row"><h1 className="m-0" ref={heading} tabIndex={-1}>{title}</h1>{badge}</div>
          {lead && <p className="muted">{lead}</p>}
        </div>
        {children && <div className="row">{children}</div>}
      </div>
    </>
  );
}
