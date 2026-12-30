import type { Mode } from './mode.ts';
import { Wallet } from './ui/wallet.tsx';

export const mode: Mode = {
  practice: false,
  fetch: (path, init) => fetch(path, init),
  Banner: () => null,
  Wallet,
};
