import { useIntl } from 'react-intl';
import { useText } from './language.tsx';

const PUCK_DIGITS = 18;
/** A key block comes about every 3 minutes, so times worked out from heights are estimates. */
export const BLOCK_MS = 180_000;

/** Exact decimal text: puck are too many for a JavaScript number. */
export function gajuText(puck: bigint): `${number}` {
  const digits = puck.toString().padStart(PUCK_DIGITS + 1, '0');
  const whole = digits.slice(0, -PUCK_DIGITS);
  const part = digits.slice(-PUCK_DIGITS).replace(/0+$/, '');
  return (part ? `${whole}.${part}` : whole) as `${number}`;
}

/** Everything that depends on the language, in one place. */
export function useFormat() {
  const intl = useIntl();
  const text = useText();
  const gaju = (puck: bigint, options: Intl.NumberFormatOptions) =>
    text('amount', {
      amount: new Intl.NumberFormat(intl.locale, options).format(gajuText(puck)),
    });
  return {
    /** The exact amount, to the last puck. */
    gaju: (puck: bigint) => gaju(puck, { maximumFractionDigits: PUCK_DIGITS }),
    /** For estimates, such as the network fee. */
    roughGaju: (puck: bigint) => gaju(puck, { maximumSignificantDigits: 2 }),
    // No weekdays: in Japanese, 木 is also Thursday (ADR 0024).
    date: (ms: number) => intl.formatDate(ms, { dateStyle: 'medium' }),
    dateTime: (ms: number) => intl.formatDate(ms, { dateStyle: 'medium', timeStyle: 'short' }),
    /** People in different zones read the same deadline (ADR 0024). `Intl` won't add a zone to `dateStyle`. */
    deadline: (ms: number) => intl.formatDate(ms, {
      day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    }),
    time: (ms: number) => intl.formatDate(ms, { timeStyle: 'short' }),
    number: (value: number) => intl.formatNumber(value),
    list: (items: string[]) => intl.formatList(items, { type: 'conjunction' }),
  };
}

export const timeOfHeight = (height: number, current: number, now = Date.now()) =>
  now + (height - current) * BLOCK_MS;
export const heightAtTime = (ms: number, current: number, now = Date.now()) =>
  current + Math.floor((ms - now) / BLOCK_MS);

/** `ak_2Fx…9Qw`: enough to compare by eye. */
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-3)}`;
