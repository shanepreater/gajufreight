import { act, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { mode } from '#mode';
import type { Shipment } from '../src/api/schemas.ts';
import { App } from '../src/app.tsx';
import companies from '../../../demo/companies.json';

/** Practice mode's own answers. */
export const answer = mode.fetch;
const found = (name: string) => companies.find((each) => each.name.startsWith(name));
export const idOf = (name: string) => found(name)?.id ?? '';
export const walletOf = (name: string) => found(name)?.wallet ?? '';

/** Practice mode answers everything except the paths given. */
export const instead = (answers: Record<string, () => Promise<Response> | Response>) => {
  mode.fetch = vi.fn((path: string, init?: RequestInit) => {
    const other = Object.entries(answers).find(([part]) => path.includes(part));
    return other ? Promise.resolve(other[1]()) : answer(path, init);
  });
};
export const refuse = (code: string, status: number) => () => Response.json({ code }, { status });

/** Practice mode's answers, with each shipment changed on the way. */
export const changed = (path: string, change: (shipment: Shipment) => Shipment) => {
  mode.fetch = async (asked, init) => {
    const response = await answer(asked, init);
    if (!asked.startsWith(path) || init?.method === 'POST' || /\/(goods|fees)$/.test(asked)) return response;
    const body = (await response.json()) as Shipment & { shipments?: Shipment[] };
    return Response.json(body.shipments ? { ...body, shipments: body.shipments.map(change) } : change(body));
  };
};

export const open = (path = '/') => {
  window.history.replaceState(null, '', path);
  return render(<App />);
};
/** A clock that `later` can move on, for a test that waits for a refresh, a retry or a block. Call it before `open`. */
export const startClock = () => vi.useFakeTimers({ shouldAdvanceTime: true });
export const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Past the one retry, past a page's next refresh, and past a signed request becoming final. */
export const RETRIED = 1500;
export const REFRESHED = 5500;
export const FINAL = 8500;

/** A choice in the menu. jsdom can't open popovers, so it stays hidden; the browser tests open it. */
export const inMenu = (name: string | RegExp) => screen.getByRole('button', { name, hidden: true });

/** One thing that happened, as the API tells it. */
export const event = (name: string, details: Record<string, string>, final = true) => ({
  event: name, details, caller: walletOf('Nordhaven'), tx_hash: 'th_same', height: 9, time: Date.now(), final,
});
