import { gajus } from './example.ts';

/** One trip in two legs, as its forwarder (`legs.tsx`) and its second carrier (`job.tsx`) see it. */
const at = (month: number, day: number, hour = 0, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();
export const COLLECT = at(11, 4, 8);
export const CONFIRM_BY = at(11, 3, 9);
export const CONFIRM_BLOCK = 1_206_780;
export const COLLECTED = at(11, 4, 8, 40);
export const DELIVERED = at(11, 5, 10, 50);
export const DELIVER_BY = at(11, 5, 17);
export const FUND_BY = at(11, 2);

export const PRICE = gajus(3_000);
export const FEE = gajus(30);
export const LEGS_COST = [gajus(1_500), gajus(400)] as const;
export const FIRST_QUOTE = gajus(420);

/** Every payment in and out, in order. What comes in is 20%, 50% and 30% of the price. Leg 2 isn't locked yet. */
export const PAYMENTS = [
  { on: at(10, 1), what: 'confirm', change: -FEE, done: true },
  { on: at(10, 1), what: 1, change: -LEGS_COST[0], done: true },
  { on: at(10, 2), what: 'CNNGB', change: gajus(600), done: true },
  { on: FUND_BY, what: 2, change: -LEGS_COST[1], done: false },
  { on: FUND_BY, what: 'NLRTM', change: gajus(1_500), done: false },
  { on: at(11, 5), what: 'delivery', change: gajus(900), done: false },
] as const;

/** What the forwarder is up or down by after each payment. */
export function positions() {
  let total = 0n;
  return PAYMENTS.map(({ change }) => (total += change));
}
