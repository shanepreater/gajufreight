import { type ReactNode, useEffect, useRef } from 'react';
import { Link, NavLink } from 'react-router';
import { mode } from '#mode';
import darkLogo from '../../../../docs/brand/logo/logo-horizontal-dark.svg';
import logo from '../../../../docs/brand/logo/logo-horizontal.svg';
import { useShipments, useStaleSince } from '../api/client.ts';
import { COMING_SOON } from '../coming-soon/parts.tsx';
import { Badge, Icon, OutOfDate, isStillReading } from './basics.tsx';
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
          <img className="on-dark" src={darkLogo} alt={APP} />
        </Link>
        {!mode.practice && <span className="env"><T id="env.testnet" /></span>}
        <nav className="app-nav" aria-label={text('nav.main')}>
          <NavLink to="/" end>{company ? <ListTitle /> : <T id="shipments.title" />}</NavLink>
          {company && <RequestLink />}
        </nav>
        {company ?? <Menu />}
      </header>
      <main id="main" className="stack">{company && <Stale />}{children}</main>
      {company && <Footer />}
    </>
  );
}

/** On every page, because the pages themselves still get answers. */
function Stale() {
  const { me } = useCast();
  const { refetch } = useShipments();
  const format = useFormat();
  const since = useStaleSince();
  return since !== null && (
    <OutOfDate text={me.role === 'consignee' ? 'stale.customer' : 'stale.text'} since={format.time(since)} retry={() => void refetch()} />
  );
}

/** What this company's own list is called: a customer has deliveries, not shipments. */
const ListTitle = () => <T id={useCast().me.role === 'consignee' ? 'track.title' : 'shipments.title'} />;

const RequestLink = () =>
  useCast().me.role === 'shipper' && <NavLink to="/request-quotes"><T id="request.title" /></NavLink>;

const MENU = 'menu';

/** What applies to every page, kept out of the header until it's asked for. */
function Menu({ who, children }: { who?: string; children?: ReactNode }) {
  const [language, choose] = useLanguage();
  return (
    <div className="app-menu">
      <button className="btn" type="button" popoverTarget={MENU}>
        {who && <span className="sr-only"><T id="menu.title" /></span>}
        <span className="who">{who ?? <T id="menu.title" />}</span>
        <Icon name="down" />
      </button>
      <div className="menu-panel" id={MENU} popover="auto">
        {children}
        <Choices title="language.picker">
          {Object.entries(LANGUAGES).map(([tag, { name }]) => (
            <Choice key={tag} chosen={tag === language} choose={() => choose(tag as Language)}>
              <span lang={tag}>{name}</span>
            </Choice>
          ))}
        </Choices>
      </div>
    </div>
  );
}

/** The menu, with the companies too. */
export function CompanyMenu() {
  const { me, players, become } = useCast();
  return (
    <Menu who={me.name}>
      <Choices title="company.picker">
        {players.map(({ id, name, role }) => (
          <Choice key={id} chosen={id === me.id} choose={() => become(id)}>
            <span>{name} <small><T id={`role.${role}`} /></small></span>
          </Choice>
        ))}
      </Choices>
    </Menu>
  );
}

function Choices({ title, children }: { title: MessageId; children: ReactNode }) {
  return <div role="group" aria-labelledby={title}><h2 id={title}><T id={title} /></h2>{children}</div>;
}

/** Choosing closes the menu: the browser does that, and puts the focus back on its button. */
function Choice({ chosen, choose, children }: { chosen: boolean; choose: () => void; children: ReactNode }) {
  return (
    <button className="menu-item" type="button" aria-pressed={chosen} onClick={choose}
      popoverTarget={MENU} popoverTargetAction="hide">
      {children}{chosen && <Icon name="check" />}
    </button>
  );
}

function Footer() {
  const { me } = useCast();
  const { data, error } = useShipments();
  const format = useFormat();
  const lost = useStaleSince() !== null;
  const behind = isStillReading(error) || (!data && !error) || (data && data.read_to < data.height);
  const [tone, sync] = behind && !lost
    ? (['pending', 'sync.behind'] as const)
    : error || lost ? (['warn', 'sync.lost'] as const) : (['ok', 'sync.ok'] as const);
  return (
    <footer className="app-foot">
      <span className="row">
        <T id={mode.practice ? 'footer.practice' : 'footer.testnet'} />
        <Badge tone={tone}><T id={sync} /></Badge>
      </span>
      <Link className="btn quiet" to={COMING_SOON}><T id="soon.title" /></Link>
      {data && me.role !== 'consignee' && <span><T id="footer.block" values={{ height: format.number(data.height) }} /></span>}
    </footer>
  );
}

interface PageHeadProps {
  title: string;
  /** In the browser's tab, if it says more. */
  tab?: string;
  /** To the company's own list, or to somewhere else. */
  back?: boolean | { to: string; title: MessageId };
  badge?: ReactNode;
  lead?: ReactNode;
  children?: ReactNode;
}

/** Names the page, in the tab too, and moves focus to it after a link is followed. */
export function PageHead({ title, tab = title, back, badge, lead, children }: PageHeadProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if ((window.history.state as { idx?: number } | null)?.idx) {
      window.scrollTo(0, 0); // focusing alone could leave the title under the practice bar
      heading.current?.focus({ preventScroll: true });
    }
  }, []);
  const text = useText();
  const app: MessageId = mode.practice ? 'tab.practice' : 'tab.live';
  return (
    <>
      <title>{text(app, { page: tab })}</title>
      {back && (
        <Link className="crumb" to={back === true ? '/' : back.to}>
          <Icon name="back" /> {back === true ? <ListTitle /> : <T id={back.title} />}
        </Link>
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
