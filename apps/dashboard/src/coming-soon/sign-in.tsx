import { Fact, Tile } from '../ui/basics.tsx';
import { useFormat } from '../ui/format.ts';
import { T } from '../ui/language.tsx';
import { EXAMPLE, NEXT_SHIFT_ENDS, SHIFT_ENDS } from './example.ts';
import { E, Go, type Screen, Soon, WalletBox } from './parts.tsx';

const PORT = 'Noordkade Port Services';
const NEXT = 'Anahera P.';
const ACCOUNT = 'ak_6Tn…3Qa';

function SignIn() {
  return (
    <>
      <WalletBox />
      <label className="choice"><input type="checkbox" /> <T id="signIn.keep" /></label>
      <p className="muted text-sm"><T id="signIn.keep.hint" /></p>
      <section className="card">
        <h2><T id="signIn.why" /></h2>
        <p><T id="signIn.why.keys" /></p>
        <p><T id="signIn.why.each" /></p>
      </section>
      <section className="card">
        <h2><T id="signIn.new" /></h2>
        <p><T id="signIn.new.text" /></p>
        <Go to="join/company" id="join.title" />
      </section>
    </>
  );
}

function Reopen() {
  const { time } = useFormat();
  return (
    <>
      <div className="empty py-6">
        <Tile name="lock" />
        <p>{PORT}<br /><T id="signIn.until" values={{ time: time(SHIFT_ENDS) }} /></p>
      </div>
      <Soon id="signIn.lock" look="primary block" />
      <Soon id="signIn.pin" look="block" />
      <Soon id="signIn.notYou" look="block" />
    </>
  );
}

function Switch() {
  const { time } = useFormat();
  return (
    <>
      <button className="btn block" type="button">
        <T id="signIn.switch.other" values={{ name: NEXT, time: time(NEXT_SHIFT_ENDS) }} />
      </button>
      <Soon id="signIn.switch.someone" look="primary block" />
      <p className="muted text-sm"><T id="signIn.switch.own" /></p>
    </>
  );
}

function Account() {
  const { time } = useFormat();
  return (
    <>
      <p className="m-0"><strong>{EXAMPLE.handler}</strong><br />{PORT}</p>
      <dl className="facts">
        <Fact label="signIn.account.role"><T id="team.role.handler" /></Fact>
        <Fact label="signIn.account.address"><span className="mono">{ACCOUNT}</span></Fact>
        <Fact label="signIn.account.session"><T id="signIn.account.until" values={{ time: time(SHIFT_ENDS) }} /></Fact>
        <Fact label="signIn.account.locks"><E id="signIn.account.locksAfter" /></Fact>
      </dl>
      <Soon id="signIn.switch" look="block" />
      <Soon id="signIn.out" look="block" />
    </>
  );
}

/** One signature starts a shift; the phone's own lock reopens it (ADR 0008). */
export const SIGN_IN: Screen = {
  title: 'signIn.title',
  about: 'signIn.about',
  icon: 'lock',
  parts: {
    wallet: { name: 'signIn.title', lead: 'signIn.lead', width: 'form', Body: SignIn },
    reopen: { name: 'signIn.reopen', title: 'signIn.reopen.title', width: 'phone', Body: Reopen },
    switch: { name: 'signIn.switch', title: 'signIn.switch.title', lead: 'signIn.switch.lead', width: 'phone', Body: Switch },
    account: { name: 'signIn.account', width: 'phone', Body: Account },
  },
};
