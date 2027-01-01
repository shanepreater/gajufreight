/** Scan-in, delivery and the customer's page. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mode } from '#mode';
import type { Shipment } from '../src/api/schemas.ts';
import { type Action, load, open as ask, save, sign, tick } from '../src/practice/world.ts';
import { labelFrom } from '../src/screens/package-check.tsx';
import { answer, changed, event, idOf, inMenu, instead, open, refuse, walletOf } from './helpers.tsx';

const actAs = (name: string) => sessionStorage.setItem('gf-company', idOf(name));
/** The samples: 0 paid out, 1 past Yantian with 3,000 木 agreed, 2 quoted, 3 new. */
const sample = (index: number) => load().shipments[index]?.id ?? '';
const codeOf = (index: number) => load().shipments[index]?.code ?? '';
const wrongCode = () => (codeOf(1) === '000000' ? '111111' : '000000');

/** Signs a step in the stored world, as another tab would. It's final `ago` later. */
function happened(action: Action, ago = 60_000) {
  const world = load();
  const now = Date.now() - ago;
  const opened = ask(world, action, now);
  if (typeof opened === 'string') throw new Error(opened);
  sign(world, opened.id, now);
  tick(world, now + 2000);
  save(world);
}
const scannedAtRotterdam = (ago?: number) => {
  happened({
    kind: 'scan-in', shipment: sample(1),
    body: { signer: walletOf('Maasvlakte'), location: 'NLRTM', packages: ['P1', 'P2', 'P3'], note: '' },
  }, ago);
};
/** What the app sends to a path, as it goes by. */
const sentTo = (path: string) => {
  const sent: Record<string, unknown>[] = [];
  mode.fetch = (asked, init) => {
    if (asked.endsWith(path) && typeof init?.body === 'string') sent.push(JSON.parse(init.body) as Record<string, unknown>);
    return answer(asked, init);
  };
  return sent;
};

beforeEach(() => {
  mode.fetch = answer;
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([['p2', 'P2'], [' 2 ', 'P2'], ['２', 'P2'], ['P 12', 'P12'], ['x9', 'X9'], ['  ', '']])('reads the label "%s" as "%s"', (typed, label) => {
  expect(labelFrom(typed)).toBe(label);
});

describe('scan-in', () => {
  beforeEach(() => {
    actAs('Maasvlakte');
  });

  it('counts packages ticked, typed and all together', async () => {
    const user = userEvent.setup();
    open(`/shipments/${sample(1)}/scan-in`);
    expect(await screen.findByRole('button', { name: 'Choose the packages first' })).toBeDisabled();
    const label = screen.getByLabelText('Or type the number on a label');
    await user.type(label, '2{Enter}');
    expect(screen.getByRole('checkbox', { name: /P2/ })).toBeChecked();
    expect(label).toHaveAccessibleDescription('P2 added');
    await user.type(label, 'p2{Enter}');
    expect(label).toHaveAccessibleDescription('P2 is already counted');
    await user.type(label, '7{Enter}');
    expect(label).toHaveAccessibleDescription("P7 isn't on this shipment. Set it aside");
    expect(label).toBeInvalid();
    expect(screen.getByRole('button', { name: 'Scan in 1 of 3' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'All of them' }));
    expect(screen.getByRole('button', { name: 'All of them' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Scan in 3 of 3' })).toBeEnabled();
    expect(screen.queryByText('What happened?')).toBeNull();
  });

  it('records what is missing and why, without stopping the port', async () => {
    const user = userEvent.setup();
    const sent = sentTo('/scan-in');
    open(`/shipments/${sample(1)}/scan-in`);
    await user.click(await screen.findByRole('checkbox', { name: /P1/ }));
    expect(screen.getByText('Packages missing: P2 and P3')).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: /P3/ }));
    expect(screen.getByText('Package missing: P2')).toBeVisible();
    await user.click(screen.getByRole('radio', { name: 'Set aside, damaged or held' }));
    await user.type(screen.getByLabelText('Note'), 'Wet box');
    await user.click(screen.getByRole('button', { name: 'Scan in 2 of 3' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign the scan-in' })).toBeVisible();
    expect(sent).toEqual([{
      signer: walletOf('Maasvlakte'), location: 'NLRTM', packages: ['P1', 'P3'], note: 'Set aside, damaged or held. Wet box',
    }]);
    expect(screen.getByText('This releases').parentElement).toHaveTextContent('900 木'); // 30% of 3,000
    expect(screen.getByText(/pays 900 木 to Tasman Freight Forwarding. It can't be undone/)).toBeVisible();
    expect(screen.getByText(/^2 of 3/)).toHaveTextContent('P1 and P3');
  });
});

describe('delivery', () => {
  beforeEach(() => {
    scannedAtRotterdam();
    actAs('Brabant');
  });
  const start = async () => {
    const user = userEvent.setup();
    open(`/shipments/${sample(1)}/deliver`);
    await user.click(await screen.findByRole('button', { name: 'All of them' }));
    return user;
  };

  it('with the code and every package releases the rest, and keeps the code nowhere', async () => {
    const sent = sentTo('/deliver');
    const user = await start();
    await user.type(screen.getByLabelText('Received by'), 'Anna');
    const code = codeOf(1);
    await user.type(screen.getByLabelText("Customer's 6-digit code"), `${code.slice(0, 3)} ${code.slice(3)}`);
    await user.click(screen.getByRole('button', { name: 'Deliver 3 of 3' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign the delivery' })).toBeVisible();
    expect(screen.getByText(/pays the last 1,500 木 to Tasman Freight Forwarding/)).toBeVisible();
    expect(screen.getByText('Given by the customer, and it matches')).toBeVisible();
    expect(sent).toEqual([{ signer: walletOf('Brabant'), packages: ['P1', 'P2', 'P3'], note: 'Received by Anna', code }]);
    const kept = JSON.stringify(window.history.state, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value));
    expect(kept).toContain('P3'); // the step is there
    expect(kept).not.toContain(code);
    expect(kept).not.toContain('Anna');
  });

  it.each([['amount', '5'], ['signer', 'ak_other']])('offers nothing to sign when the %s is not as asked', async (field, value) => {
    const others = mode.fetch;
    mode.fetch = async (path, init) => {
      const response = await others(path, init);
      return path.endsWith('/deliver') ? Response.json({ ...(await response.json()) as object, [field]: value }) : response;
    };
    const user = await start();
    await user.type(screen.getByLabelText('Received by'), 'Anna');
    await user.type(screen.getByLabelText("Customer's 6-digit code"), codeOf(1));
    await user.click(screen.getByRole('button', { name: 'Deliver 3 of 3' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("an answer we don't understand");
    expect(screen.queryByRole('button', { name: 'Sign for me' })).toBeNull();
  });

  it('asks for all six digits before it uses up a try', async () => {
    const sent = sentTo('/deliver');
    const user = await start();
    const code = screen.getByLabelText("Customer's 6-digit code");
    await user.type(code, '12345');
    await user.click(screen.getByRole('button', { name: 'Deliver 3 of 3' }));
    expect(code).toBeInvalid();
    expect(code).toHaveAccessibleDescription('Enter all 6 digits');
    expect(sent).toEqual([]);
  });

  it('explains a wrong code, then a locked one, and can go on without', async () => {
    const user = await start();
    const code = screen.getByLabelText("Customer's 6-digit code");
    await user.type(code, wrongCode());
    const deliver = () => user.click(screen.getByRole('button', { name: 'Deliver 3 of 3' }));
    await deliver();
    expect(await screen.findByRole('alert')).toHaveTextContent("That's not the code");
    expect(code).toBeInvalid();
    expect(code).toHaveAccessibleDescription(/That's not the code/);
    await user.type(code, '{Backspace}');
    expect(screen.queryByRole('alert')).toBeNull(); // not about what is typed now
    await user.type(code, wrongCode().slice(-1));
    for (let tries = 1; tries < 5; tries += 1) {
      await deliver();
      await waitFor(() => { expect(load().shipments[1]?.wrongCodes).toBe(tries + 1); });
      await screen.findByRole('button', { name: 'Deliver 3 of 3' });
    }
    await deliver();
    await waitFor(() => { expect(screen.getByRole('alert')).toHaveTextContent('The code is locked'); });

    await user.click(screen.getByRole('button', { name: "They don't have the code" }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('The last payment waits about 1 day')).toBeVisible();
    await deliver();
    expect(await screen.findByText('This payment will wait')).toBeVisible();
    expect(screen.getByText('Not given')).toBeVisible();
    expect(screen.queryByText(/pays the last/)).toBeNull();
  });

  it('that is short makes the last payment wait, even with the code', async () => {
    const user = await start();
    await user.type(screen.getByLabelText("Customer's 6-digit code"), codeOf(1));
    await user.click(screen.getByRole('checkbox', { name: /P2/ }));
    expect(screen.getByText('2 of 3 delivered, so the last payment waits')).toBeVisible();
    expect(screen.getByText(/can't release the 1,500 木 after that yet/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Deliver 2 of 3' }));
    expect(await screen.findByText('This payment will wait')).toBeVisible();
  });
});

describe('a scan-in someone else made first', () => {
  const toSigning = async () => {
    actAs('Maasvlakte');
    const user = userEvent.setup();
    open(`/shipments/${sample(1)}/scan-in`);
    await user.click(await screen.findByRole('button', { name: 'All of them' }));
    await user.click(screen.getByRole('button', { name: 'Scan in 3 of 3' }));
    await screen.findByRole('button', { name: 'Sign for me' });
    return user;
  };

  it('is not offered again', async () => {
    const user = await toSigning();
    await user.click(screen.getByRole('button', { name: 'I turned it down in my wallet' }));
    scannedAtRotterdam();
    await user.click(screen.getByRole('link', { name: 'Make a new request' }));
    expect(await screen.findByText(/has nothing to do here now/)).toBeVisible();
  });

  it('is recorded, but never said to have paid', async () => {
    const user = await toSigning();
    // Another confirmer records it, so this request still stands.
    happened({
      kind: 'scan-in', shipment: sample(1),
      body: { signer: walletOf('Brabant'), location: 'NLRTM', packages: ['P1', 'P2', 'P3'], note: '' },
    });
    await user.click(screen.getByRole('button', { name: 'Sign for me' }));
    expect(await screen.findByText(/this one paid nothing/, undefined, { timeout: 12_000 })).toBeVisible();
    expect(screen.queryByText(/has been paid to/)).toBeNull();
  }, 20_000);
});

it.each([['Maasvlakte', 'deliver'], ['Brabant', 'deliver'], ['Aroha', 'scan-in']])('does not let %s open %s out of turn', async (name, step) => {
  actAs(name); // Rotterdam is next
  open(`/shipments/${sample(1)}/${step}`);
  expect(await screen.findByText(/has nothing to do here now/)).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

describe('the customer', () => {
  beforeEach(() => {
    actAs('Lindqvist');
  });
  const shownCode = () => `${codeOf(1).slice(0, 3)} ${codeOf(1).slice(3)}`;

  it('sees only deliveries that are booked, and nothing about money', async () => {
    open();
    const list = await screen.findByRole('list');
    expect(screen.getByRole('link', { name: 'My deliveries' })).toBeVisible();
    expect(await within(list).findAllByRole('listitem')).toHaveLength(2);
    expect(document.querySelector('main')).not.toHaveTextContent('木');
  });

  it('gets the code only once every scan-in is done', async () => {
    const { unmount } = open(`/shipments/${sample(1)}`);
    expect(await screen.findByText(/appears here when the goods are on the last leg/)).toBeVisible();
    expect(screen.queryByText(shownCode())).toBeNull();
    unmount();
    scannedAtRotterdam();
    open(`/shipments/${sample(1)}`);
    expect(await screen.findByText(shownCode())).toBeVisible();
    expect(screen.getByText('Give it to the driver once your goods are in front of you')).toBeVisible();
    expect(document.body).not.toHaveTextContent('木');
    expect(document.body).not.toHaveTextContent(/th_|ak_|block/i);
  });

  it("is told whose delivery it isn't, and sees no code", async () => {
    scannedAtRotterdam();
    mode.fetch = async (path, init) => {
      const response = await answer(path, init);
      if (!path.endsWith('/goods')) return response;
      return Response.json({ ...(await response.json()) as object, deliver_to: 'Someone Else, 1 Other Street' });
    };
    open(`/shipments/${sample(1)}`);
    expect(await screen.findByText(/Lindqvist/, { selector: '.alert *, .alert' })).toBeVisible();
    expect(screen.queryByText(shownCode())).toBeNull();
  });

  it('is not shown a delivery to a company whose name only starts the same', async () => {
    scannedAtRotterdam();
    mode.fetch = async (path, init) => {
      const response = await answer(path, init);
      if (!path.endsWith('/goods')) return response;
      return Response.json({ ...(await response.json()) as object, deliver_to: 'Lindqvist Retail BV Logistics, 1 Other Street' });
    };
    const { unmount } = open(`/shipments/${sample(1)}`);
    expect(await screen.findByText(/Lindqvist/, { selector: '.alert *, .alert' })).toBeVisible();
    expect(screen.queryByText(shownCode())).toBeNull();
    unmount();
    open();
    expect(await screen.findByText('Nothing on its way')).toBeVisible();
  });

  it('gets a code that comes after the page was opened', async () => {
    scannedAtRotterdam();
    let hasCode = false;
    mode.fetch = async (path, init) => {
      const response = await answer(path, init);
      if (!path.endsWith('/goods') || hasCode) return response;
      return Response.json({ ...(await response.json()) as object, delivery_code: null });
    };
    open(`/shipments/${sample(1)}`);
    await screen.findByText('Glassware');
    expect(screen.queryByText(shownCode())).toBeNull();
    hasCode = true;
    expect(await screen.findByText(shownCode(), undefined, { timeout: 7000 })).toBeVisible();
  }, 12_000);

  it('is told when their goods could not be looked up, not that there are none', async () => {
    instead({ '/goods': refuse('INTERNAL_ERROR', 500) });
    open();
    expect(await screen.findByRole('alert', undefined, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText('Nothing on its way')).toBeNull();
    mode.fetch = answer;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByRole('link', { name: 'Follow it' })).toHaveLength(2);
  });

  it('is told when the page has stopped updating', async () => {
    open(`/shipments/${sample(1)}`);
    await screen.findByText(/appears here when the goods/);
    mode.fetch = () => Promise.reject(new Error('offline'));
    expect(await screen.findByText('This may be out of date', undefined, { timeout: 12_000 })).toBeVisible();
    expect(screen.queryByText(/money/i, { selector: 'main *' })).toBeNull();
  }, 15_000);

  it("sees the ports' scans, not one the forwarder made", async () => {
    changed('/api/shipments', (shipment) => ({
      ...shipment, timeline: [...shipment.timeline, { ...event('CheckpointAdded', { kind: 'ScanIn', location: 'NLRTM' }), caller: walletOf('Tasman') }],
    }));
    open(`/shipments/${sample(1)}`);
    expect(await screen.findByText('Scanned in at Yantian')).toBeVisible();
    expect(screen.queryByText('Scanned in at Rotterdam')).toBeNull();
  });

  it('says when the goods are not known on this computer', async () => {
    instead({ '/goods': refuse('UNKNOWN_DOCUMENT', 404) });
    open(`/shipments/${sample(1)}`);
    expect(await screen.findByRole('alert')).toBeVisible();
  });
});

it.each(['Aroha', 'Tasman', 'Brabant', 'Maasvlakte'])('never shows %s the code', async (name) => {
  scannedAtRotterdam();
  actAs(name);
  open(`/shipments/${sample(1)}`);
  expect(await screen.findByText('Glassware')).toBeVisible();
  const code = codeOf(1);
  expect(document.body).not.toHaveTextContent(new RegExp(`${code.slice(0, 3)} ?${code.slice(3)}`));
});

it('updates the timeline without a reload, and calls nothing paid before it is final', async () => {
  open(`/shipments/${sample(1)}`);
  const stages = await screen.findByRole('list', { name: 'Stage payments' });
  const rotterdam = () => within(stages).getAllByRole('listitem')[1];
  expect(rotterdam()).toHaveTextContent('Locked');
  const steps = () => within(screen.getByRole('region', { name: "What's happened" })).getAllByRole('listitem');
  const before = steps().length;
  vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] }); // so it can't become final meanwhile
  scannedAtRotterdam(3000);
  await waitFor(() => { expect(rotterdam()).toHaveTextContent('Releasing'); }, { timeout: 7000 });
  expect(steps().length).toBeGreaterThan(before);
  vi.setSystemTime(Date.now() + 10_000);
  await waitFor(() => { expect(rotterdam()).toHaveTextContent('Paid'); }, { timeout: 7000 });
}, 20_000);

it('says a delivery that was not proven still has its last payment locked', async () => {
  scannedAtRotterdam();
  happened({ kind: 'deliver', shipment: sample(1), body: { signer: walletOf('Brabant'), packages: ['P1', 'P2', 'P3'], note: '' } }, 30_000);
  actAs('Tasman');
  open(`/shipments/${sample(1)}`);
  const stages = await screen.findByRole('list', { name: 'Stage payments' });
  expect(within(stages).getAllByRole('listitem').map(({ textContent }) => /Paid|Locked/.exec(textContent)?.[0])).toEqual(['Paid', 'Paid', 'Locked']);
  expect(screen.getByText(/The last payment waits/)).toBeVisible();
});

describe('a price paid in full before the delivery', () => {
  const allPaid = (status: Shipment['status']) => changed('/api/shipments', (shipment) => {
    const { agreed, money } = shipment;
    // Amounts are text here, as the API sends them.
    const plain = money && { ...money, held: '0' as unknown as bigint, paid: money.price };
    return {
      ...shipment, status, money: plain, settled_money: plain,
      agreed: agreed && { ...agreed, schedule: [{ location: 'CNYTN', pct: 100, paid: true }] },
    };
  });

  it('leaves no payment waiting afterwards', async () => {
    allPaid('Delivered');
    open(`/shipments/${sample(1)}`);
    expect(await screen.findByRole('list', { name: 'Stage payments' })).toHaveTextContent('Paid');
    expect(screen.queryByText(/The last payment waits/)).toBeNull();
  });

  it('is not promised again by the delivery, with the code or without', async () => {
    allPaid('InTransit');
    actAs('Brabant');
    const user = userEvent.setup();
    open(`/shipments/${sample(1)}/deliver`);
    await user.click(await screen.findByRole('button', { name: 'All of them' }));
    expect(screen.getByText(/has already been paid in full/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: "They don't have the code" }));
    expect(screen.getByText(/has already been paid in full/)).toBeVisible();
    expect(screen.queryByText(/last payment waits/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Deliver 3 of 3' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign the delivery' })).toBeVisible();
    expect(screen.getByText(/has already been paid in full/)).toBeVisible();
    expect(screen.queryByText(/without a dispute/)).toBeNull();
  });
});

it.each([['scan-in', 'Maasvlakte', 'Yantian', 'port'], ['deliver', 'Brabant', 'Maasvlakte', 'delivery']])(
  'starts %s afresh for another company', async (step, first, second, kind) => {
    if (step === 'deliver') scannedAtRotterdam();
    mode.fetch = async (path, init) => {
      const response = await answer(path, init);
      if (path !== '/api/companies') return response;
      const body = (await response.json()) as { name: string; place: string | null; kinds: string[] }[];
      // Two of a kind at the same place, so it's the turn of both.
      return Response.json(body.map((each) => (each.name.startsWith(second)
        ? { ...each, kinds: [kind], place: step === 'scan-in' ? 'NLRTM' : each.place } : each)));
    };
    actAs(first);
    const user = userEvent.setup();
    open(`/shipments/${sample(1)}/${step}`);
    await user.click(await screen.findByRole('checkbox', { name: /P1/ }));
    await user.click(inMenu(new RegExp(second)));
    expect(await screen.findByRole('checkbox', { name: /P1/ })).not.toBeChecked();
  },
);
