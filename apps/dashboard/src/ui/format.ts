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

/** An amount of Gaju someone typed, such as `3,000.5`, exactly in puck. Null if it isn't one above 0. */
export function puckFrom(typed: string, mark: string, group: string): bigint | null {
  // `normalize` also turns the thin spaces French groups digits with into plain ones.
  const [whole = '', part = '', ...more] = typed.normalize('NFKC').trim().split(mark);
  const [first = '', ...groups] = whole.split(group.normalize('NFKC'));
  // `1,50` is a slip, not 150, so a separator counts only between groups of three.
  const isWhole = groups.length === 0 ? /^\d{0,12}$/.test(first) : /^\d{1,3}$/.test(first) && groups.every((each) => /^\d{3}$/.test(each));
  if (more.length > 0 || groups.length > 3 || !isWhole || !/^\d{0,18}$/.test(part)) return null;
  const puck = BigInt(first + groups.join('') + part.padEnd(PUCK_DIGITS, '0'));
  return puck > 0n ? puck : null;
}

/** Everything that depends on the language, in one place. */
export function useFormat() {
  const intl = useIntl();
  const text = useText();
  const gaju = (puck: bigint, options: Intl.NumberFormatOptions) =>
    text('amount', {
      amount: new Intl.NumberFormat(intl.locale, options).format(gajuText(puck)),
    });
  const partOf = (part: 'decimal' | 'group', otherwise: string) =>
    intl.formatNumberToParts(12_345.6).find(({ type }) => type === part)?.value ?? otherwise;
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
    /** How long a number of blocks takes, such as `3 days`. An estimate, as every time worked out from blocks is. */
    duration: (blocks: number) => {
      const hours = (blocks * BLOCK_MS) / 3_600_000;
      const [value, unit] = hours >= 24 ? [hours / 24, 'day'] as const : hours >= 1 ? [hours, 'hour'] as const : [hours * 60, 'minute'] as const;
      return intl.formatNumber(value, { style: 'unit', unit, unitDisplay: 'long', maximumFractionDigits: 1 });
    },
    number: (value: number) => intl.formatNumber(value),
    percent: (value: number) => intl.formatNumber(value / 100, { style: 'percent', maximumFractionDigits: 1 }),
    typed: (text: string) =>
      decimalFrom(text, partOf('decimal', '.')),
    typedGaju: (text: string) => puckFrom(text, partOf('decimal', '.'), partOf('group', ',')),
    list: (items: string[]) => intl.formatList(items, { type: 'conjunction' }),
  };
}

export const timeOfHeight = (height: number, current: number, now = Date.now()) =>
  now + (height - current) * BLOCK_MS;
export const heightAtTime = (ms: number, current: number, now = Date.now()) =>
  current + Math.floor((ms - now) / BLOCK_MS);

/** As a date field holds it: yyyy-mm-dd, in local time. */
export const isoDay = (ms: number) => new Date(ms).toLocaleDateString('sv');
export const endOfDay = (day: string) => new Date(`${day}T23:59`).getTime();

/** `ak_2Fx…9Qw`: enough to compare by eye. */
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-3)}`;
