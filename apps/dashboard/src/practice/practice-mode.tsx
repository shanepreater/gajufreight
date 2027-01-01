import { useQueryClient } from '@tanstack/react-query';
import companies from '../../../../demo/companies.json';
import type { Acceptance, NewCheckpoint, NewDelivery, NewQuote, NewRequest, ToSign } from '../api/schemas.ts';
import type { Mode } from '../mode.ts';
import { Icon } from '../ui/basics.tsx';
import { T, useText } from '../ui/language.tsx';
import { type Action, type World, feesAnswer, forget, height, load, open, save, shown, sign, signing, tick } from './world.ts';

const answer = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (code: string, status: number) => answer({ code }, status);

/** The API's endpoints, answered by the pretend chain. */
function respond(world: World, path: string, body: unknown, now: number): Response {
  const [, , resource, id, part] = path.split('/'); // /api/shipments/ct_…/goods
  if (resource === 'companies') return answer(companies.toSorted((a, b) => (a.name < b.name ? -1 : 1))); // the API's order
  if (resource === 'signing-requests' && id) {
    const status = signing(world, id, now);
    return status ? answer(status) : refuse('UNKNOWN_REQUEST', 404);
  }
  if (resource !== 'shipments') return refuse('NOT_IN_PRACTICE', 404);
  if (!id) {
    if (body) return toSign(open(world, { kind: 'request', body: body as NewRequest }, now));
    const shipments = world.shipments.map((each) => shown(each, now)).sort((a, b) => b.requested_at - a.requested_at);
    return answer({ shipments, height: height(now), read_to: height(now), seconds_since_read: 0 });
  }
  const found = world.shipments.find((each) => each.id === id);
  if (!found) return refuse('UNKNOWN_SHIPMENT', 404);
  if (part === 'goods') {
    const { packages, deliver_to } = found.request.goods;
    return answer({ packages: packages.map((contents, index) => ({ id: `P${index + 1}`, contents })), deliver_to, delivery_code: found.code });
  }
  if (part === 'fees') return answer(feesAnswer);
  const action = part && body !== undefined ? actionFor(part, id, body) : null;
  if (action) return toSign(open(world, action, now));
  return part ? refuse('NOT_IN_PRACTICE', 404) : answer(shown(found, now));
}

const toSign = (opened: ReturnType<typeof open>) =>
  typeof opened === 'string' ? refuse(opened, 409) : answer(opened);

function actionFor(part: string, shipment: string, body: unknown): Action | null {
  if (part === 'quote') return { kind: part, shipment, body: body as NewQuote };
  if (part === 'accept') return { kind: part, shipment, body: body as Acceptance };
  if (part === 'scan-in') return { kind: part, shipment, body: body as NewCheckpoint };
  if (part === 'deliver') return { kind: part, shipment, body: body as NewDelivery & { code?: string } };
  return part === 'book' || part === 'confirm' ? { kind: part, shipment } : null;
}

/** Reads and saves the world each time, so tabs acting as different companies share it. */
function change<T>(step: (world: World, now: number) => T): T {
  const now = Date.now();
  const world = load(now);
  tick(world, now);
  const result = step(world, now);
  save(world);
  return result;
}

function Banner() {
  const text = useText();
  const startAgain = () => {
    if (!window.confirm(text('practice.startAgain.sure'))) return;
    forget();
    window.location.assign('/');
  };
  return (
    <>
      <div className="practice-frame" aria-hidden="true" />
      <div className="practice-bar" role="region" aria-label={text('practice.title')}>
        <span><T id="practice.bar" /></span>
        <button className="btn" type="button" onClick={startAgain}><T id="practice.startAgain" /></button>
      </div>
    </>
  );
}

function SignForMe({ request }: { request: ToSign }) {
  const queries = useQueryClient();
  const signIt = () => {
    change((world, now) => sign(world, request.id, now));
    void queries.invalidateQueries({ queryKey: ['signing', request.id] });
  };
  return (
    <div className="grids-qr" role="group" aria-labelledby="sign-kind">
      <span className="kind" id="sign-kind"><T id="practice.sign.kind" /></span>
      <button className="btn primary block" type="button" onClick={signIt}>
        <Icon name="pen" /> <T id="practice.sign" />
      </button>
      <p className="m-0 text-sm"><T id="practice.sign.text" /></p>
    </div>
  );
}

/** For the browser tests: text a third longer, to show where a screen would break (ADR 0024). */
const STRETCHED = 'gf-stretched';
const stretch = (messages: Record<string, string>) =>
  sessionStorage.getItem(STRETCHED) === null ? messages : Object.fromEntries(
    Object.entries(messages).map(([id, text]) =>
      [id, `${text}${' lorem'.repeat(Math.ceil(Math.min(text.length, 240) / 18))}`]));

export const mode: Mode = {
  practice: true,
  fetch: (path, init) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    return Promise.resolve(change((world, now) => respond(world, path, body, now)));
  },
  Banner,
  Wallet: SignForMe,
  adjust: stretch,
};
