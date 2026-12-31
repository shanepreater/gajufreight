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

/** What someone typed as a number, with their language's decimal mark, or NaN. Japanese keyboards type `４５０`. */
export function decimalFrom(typed: string, mark: string): number {
  const plain = typed.normalize('NFKC').trim().replace(mark, '.');
  return /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : NaN;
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
    time: (ms: number) => intl.formatDate(ms, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
    number: (value: number) => intl.formatNumber(value),
    typed: (text: string) =>
      decimalFrom(text, intl.formatNumberToParts(1.5).find(({ type }) => type === 'decimal')?.value ?? '.'),
    list: (items: string[]) => intl.formatList(items, { type: 'conjunction' }),
  };
}

export const timeOfHeight = (height: number, current: number, now = Date.now()) =>
  now + (height - current) * BLOCK_MS;
export const heightAtTime = (ms: number, current: number, now = Date.now()) =>
  current + Math.floor((ms - now) / BLOCK_MS);

/** `ak_2Fx…9Qw`: enough to compare by eye. */
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-3)}`;
