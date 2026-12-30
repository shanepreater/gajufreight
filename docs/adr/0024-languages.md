# ADR 0024: Every screen is translatable, with English, Japanese and French at launch

| | |
| :--- | :--- |
| **Status** | Accepted (2026-12-29, [decision log](../decision-log.md) #48; French confirmed in #57). How amounts are written in Japanese is still open ([#205](https://github.com/shanepreater/gajufreight/issues/205)) |
| **Last reviewed** | 2026-12-29 |
| **Related** | [ADR 0023](0023-ui-framework.md) · [HLD §8](../hld.md#8-system-architecture) · [Brand guide](../brand/brand-guide.md) |

## Context

The app launches in English, Japanese and French. No UI is built yet, so doing this from the first screen is cheap. Adding it later means rewriting every screen.

## Options

| Option | For | Against |
| :--- | :--- | :--- |
| **A. `react-intl` (FormatJS)** | Uses ICU MessageFormat, the standard translators' tools read, and the browser's own number, date and plural rules. Its lint rules catch hard-coded text | Message syntax takes some learning |
| **B. `react-i18next`** | Very widely used | Its own message format; ICU needs a plugin |
| **C. Lingui** | ICU, with little code | Needs a compiler plugin in the build |

These were compared from their documentation, not by building with each.

## Decision

1. **`react-intl`, with one message file per language.** Files are compiled when the app is built. Languages use standard tags: `en-GB`, `ja-JP` and `fr-FR`. Adding a left-to-right language means adding a file, not changing code. Right-to-left languages would need layout work.
2. **The first visit follows the browser's language, and falls back to English.** People can switch on any screen. The choice is saved to their profile.
3. **Messages are whole sentences with named placeholders.** Never join fragments: word order differs between languages. Plurals use ICU rules (0 is singular in French, and Japanese has one form).
4. **The browser's `Intl` formats every number, date and list.** Amounts are passed to it as exact decimal text, never as a float. Deadlines show the time zone.
5. **The API and contracts send codes and data, not sentences.** The app turns them into words. Emails use the recipient's saved language.
6. **What people type isn't translated:** company names, goods descriptions and the agreed on-chain terms show as written.
7. **A native speaker checks every language, money and signing words first.** For Japanese, that's someone at QPQ, on the running site after the testnet launch. For French, nobody is named yet. Until each is checked it is marked as a draft, and mainnet waits for the check.
8. **Japanese uses the device's own font.** Montserrat has no Japanese characters, and a full Japanese font is a large download. Set `lang`, or shared characters can appear in their Chinese forms.

**Who writes them:** a skill for each language holds its rules and terms, and the [translation guide](../ux/translation-guide.md) says what each term must mean. German, Dutch, Spanish, both kinds of Portuguese and Mandarin have skills ready, but aren't launch languages.

## Checks

- Lint fails on hard-coded text. CI fails if a launch language lacks a message.
- Browser tests run in each launch language, and in a test language with text about a third longer.

The designs were tried this way on 2026-12-29, across 189 screen states on phone and desktop. With longer text, only one kind of badge ran off the screen, on a phone. One screen, mostly in Japanese, displayed correctly.

## Open: the Gaju symbol in Japanese

木 is an everyday Japanese character ("tree") and the usual short form of Thursday. A date such as 10月29日(木) can sit beside "3,000 木". Until QPQ say how they write it in Japanese, keep the symbol in one place in the code, and keep weekdays off screens that show amounts in Japanese.

## Consequences

- Every new screen needs its English, Japanese and French text before it's done.
- Text is reviewed in the message files, so wording can change without touching code.
