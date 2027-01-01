import { createIntl } from 'react-intl';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, firstLanguage } from '../src/ui/language.tsx';

const english = LANGUAGES['en-GB'].messages as Record<string, string>;
// Only a name followed by } or , is a placeholder; plural branches hold words.
const placeholders = (message: string) =>
  [...new Set([...message.matchAll(/\{(\w+)(?=[},])/g)].map(([, name]) => name))].sort();
const tags = (message: string) => [...new Set(message.match(/<\/?\w+>/g) ?? [])].sort();

describe.each(Object.entries(LANGUAGES))('%s', (locale, { messages }) => {
  const all = Object.entries(messages as Record<string, string>);

  it('has every message, and no others', () => {
    expect(all.map(([id]) => id)).toEqual(Object.keys(english));
  });

  it('keeps every placeholder and tag', () => {
    const broken = all.filter(([id, message]) => {
      const source = english[id] ?? '';
      return placeholders(message).join() !== placeholders(source).join() || tags(message).join() !== tags(source).join();
    });
    expect(broken).toEqual([]);
  });

  it.each([0, 1, 2, 1_000_000])('can show every message with %i', (count) => {
    const intl = createIntl({ locale, messages, onError: (error) => { throw error; } });
    for (const [id, message] of all) {
      const values = Object.fromEntries(placeholders(message).map((name) => [name ?? '', count]));
      const words = (parts: string[]) => parts.join('');
      const shown = intl.formatMessage({ id }, { ...values, b: words, small: words }) as string;
      expect(shown, id).not.toMatch(/[{}<]/);
      expect(shown.trim(), id).not.toBe('');
    }
  });
});

it.each([
  ['the stored choice', 'fr-FR', ['ja-JP'], 'fr-FR'],
  ['the first browser language we have', null, ['de-DE', 'ja', 'fr-CA'], 'ja-JP'],
  ['any kind of French', null, ['fr-CA'], 'fr-FR'],
  ['English when we have none', null, ['de-DE'], 'en-GB'],
  ['the browser when the stored tag is unknown', 'xx', ['fr'], 'fr-FR'],
])('starts in %s', (_name, stored, preferred, expected) => {
  expect(firstLanguage(stored, preferred)).toBe(expected);
});
