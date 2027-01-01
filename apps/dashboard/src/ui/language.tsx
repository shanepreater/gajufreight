import { type ReactNode, createContext, use, useEffect, useState } from 'react';
import { FormattedMessage, IntlProvider, useIntl } from 'react-intl';
import { mode } from '#mode';
import english from '../messages/en-gb.json';
import french from '../messages/fr-fr.json';
import japanese from '../messages/ja-jp.json';

export type MessageId = keyof typeof english;
type Values = Record<string, ReactNode | ((parts: ReactNode[]) => ReactNode)>;
export type TextValues = Record<string, string | number>;

/** Each language by its tag, named in itself. A draft until a native speaker checks it. */
export const LANGUAGES = {
  'en-GB': { name: 'English', messages: english },
  'ja-JP': { name: '日本語（下書き）', messages: japanese },
  'fr-FR': { name: 'Français (brouillon)', messages: french },
} as const satisfies Record<string, { name: string; messages: Record<MessageId, string> }>;
export type Language = keyof typeof LANGUAGES;

const STORED = 'gf-language';
const isLanguage = (tag: string | null): tag is Language => tag !== null && tag in LANGUAGES;

/** The person's own choice, then the browser's first match, then English (ADR 0024). */
export function firstLanguage(stored: string | null, preferred: readonly string[]): Language {
  if (isLanguage(stored)) return stored;
  const known = Object.keys(LANGUAGES) as Language[];
  for (const tag of preferred) {
    const match = known.find((language) => language.slice(0, 2) === tag.slice(0, 2).toLowerCase());
    if (match) return match;
  }
  return 'en-GB';
}

const Choice = createContext<[Language, (language: Language) => void] | null>(null);

export function useLanguage() {
  const choice = use(Choice);
  if (!choice) throw new Error('useLanguage outside LanguageProvider');
  return choice;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(() =>
    firstLanguage(localStorage.getItem(STORED), navigator.languages),
  );
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const choose = (chosen: Language) => {
    localStorage.setItem(STORED, chosen);
    setLanguage(chosen);
  };
  return (
    <Choice value={[language, choose]}>
      <IntlProvider
        locale={language}
        messages={mode.adjust?.(LANGUAGES[language].messages) ?? LANGUAGES[language].messages}
      >
        {children}
      </IntlProvider>
    </Choice>
  );
}

const bold = (parts: ReactNode[]) => <strong>{parts}</strong>;

/** A message on the page. */
export function T({ id, values }: { id: MessageId; values?: Values }) {
  return <FormattedMessage id={id} values={{ b: bold, ...values }} />;
}

/** A message as text, for attributes and for use inside other messages. */
export function useText() {
  const intl = useIntl();
  return (id: MessageId, values?: TextValues) =>
    // Plain text has no bold, so <b> keeps only what's inside it.
    intl.formatMessage({ id }, { ...values, b: (parts: string[]) => parts.join('') }) as string;
}

/** A message whose name comes from the API, or a fallback if we don't know it. */
export const knownMessage = (id: string, fallback: MessageId): MessageId =>
  id in english ? (id as MessageId) : fallback;
