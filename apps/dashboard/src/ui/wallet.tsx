import { useState } from 'react';
import type { ToSign } from '../api/schemas.ts';
import { Help, Icon } from './basics.tsx';
import { T } from './language.tsx';

/** Hands the request to the person's own wallet. We never see a key (hard rule 1). */
export function Wallet({ request }: { request: ToSign }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = () =>
    navigator.clipboard.writeText(request.link).then(() => setCopied(true), () => setCopied(false));
  return (
    <>
      <div className="grids-qr" role="group" aria-labelledby="sign-kind">
        <span className="kind" id="sign-kind"><T id="wallet.kind" /></span>
        <a className="btn primary block" href={request.link}>
          <Icon name="open" /> <T id="wallet.open" />
        </a>
        <button className="btn block" type="button" onClick={() => void copy()}>
          <Icon name="copy" /> <T id="wallet.copy" />
        </button>
        <span role="status">
          {copied !== null && <T id={copied ? 'wallet.copied' : 'wallet.notCopied'} />}
        </span>
      </div>
      <div className="text-sm">
        <T id="wallet.checkHere" />
        <Help id="h-raw" title="wallet.help.title">
          <p><T id="wallet.help.raw" /></p>
          <p><T id="wallet.help.keys" /></p>
        </Help>
      </div>
    </>
  );
}
