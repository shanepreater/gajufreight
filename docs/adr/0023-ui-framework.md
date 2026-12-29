# ADR 0023: React and Vite for the dashboard and field app

| | |
| :--- | :--- |
| **Status** | Accepted (2026-12-29, [decision log](../decision-log.md) #46). Label scanning on real iPhones is still to be proved ([#201](https://github.com/shanepreater/gajufreight/issues/201)) |
| **Last reviewed** | 2026-12-29 |
| **Related** | [HLD §8](../hld.md#8-system-architecture) · [ADR 0003](0003-package-labels-and-scanning.md) · [ADR 0008](0008-app-sessions.md) · [ADR 0012](0012-transaction-building-and-grids-relay.md) · [ADR 0016](0016-hosting-and-environments.md) · [Brand guide](../brand/brand-guide.md) |

## Context

The dashboard and field app are one installable web app, served by Caddy as static files with no server code of its own (ADR 0016). It has to scan package labels, queue scans offline, unlock with WebAuthn, show the GRIDS QR code or deep link, and run under a strict content security policy. Its look comes from [`brand.css`](../brand/brand.css) and the approved designs, not from a component library.

## Options

Each candidate was built with the same page on Vite 8 (2026-12-29), and loaded in Chromium under `script-src 'self'` with Trusted Types required. All three ran with no errors.

| Option | JavaScript, gzipped | For | Against |
| :--- | --: | :--- | :--- |
| **A. React 19 + Vite** | 90 KB, with routing and data fetching | The widest choice of libraries, accessible examples and developers | The largest download |
| **B. Svelte 5 + Vite** | 24 KB, without routing | The smallest and least code | Fewer libraries and developers |
| **C. Vue 3 + Vite** | 44 KB, with routing and data fetching | Mature | No advantage here over A or B |
| **D. Next.js** | Not measured | Popular | Built around a server we don't run. [Nonces need dynamic rendering](https://nextjs.org/docs/app/guides/content-security-policy), so a strict policy is harder on static files. Its server components had a [critical flaw in 2025](https://react.dev/blog/2025/12/03/critical-security-vulnerability-in-react-server-components), which browser-only React doesn't share |

## Decision

1. **React with Vite and TypeScript, as a static single-page app.** No server rendering and no React Server Components. The extra download over Svelte is small and cached after the first visit.
2. **A small set of libraries,** each pinned, with its reason in the PR that adds it:

   | Need | Choice |
   | :--- | :--- |
   | Routing | React Router |
   | Fetching and caching | TanStack Query |
   | Checking API responses | Zod |
   | Installing and working offline | `vite-plugin-pwa`, with our own service worker |
   | Offline scan queue | IndexedDB through `idb` |
   | Styling | Tailwind v4 on `brand.css` |
   | Languages | `react-intl` ([ADR 0024](0024-languages.md)) |
   | Dialogs, popovers and session unlock | The browser's own `<dialog>`, popover and WebAuthn |

3. **Label scanning uses `barcode-detector`, backed by `zxing-wasm`, on every browser.** Safari on iOS [has no built-in reader](https://caniuse.com/wf-barcode), and one reader everywhere means one behaviour to test.
   - **We serve the reader's 413 KB WebAssembly file ourselves.** By default it's fetched from a public CDN, which would break the security policy and offline use. It loads only when a scan screen opens, and is then cached.
   - **The policy adds `'wasm-unsafe-eval'`** to `script-src`. It allows compiling WebAssembly but not evaluating JavaScript; without it the reader fails.
   - **Typing the package ID and check code always works,** whatever the camera does (ADR 0003).

### Scanner comparison

Run in WebKit 26.6, the engine under Safari, on a Mac (2026-12-29). Generated images at 1280 × 720 held our real label content, five of each: clean, small, rotated, upside down, dark, noisy, angled, damaged, and three labels at once.

| Library | Result | Typical time | Worst |
| :--- | :--- | --: | --: |
| **`zxing-wasm`** | Read every label in every image | 2 ms | 11 ms |
| `qr` | Read every image, but only one label when three were in view | 1 ms | 6 ms |
| `jsQR` | Failed on the noisy images and on three labels; no release since 2021 | 8 ms | 250 ms |

**What this doesn't show:** real cameras, focus, glare, creased labels, blur, or an iPhone's speed. #201 tests those on real phones. If the camera falls short there, `qr` is the fallback library, one label at a time.

## Consequences

- `apps/dashboard` is built from the approved designs (#195), starting with [#187](https://github.com/shanepreater/gajufreight/issues/187).
- **iPhones can scan before they can sign:** GajuMobile has no iOS version yet ([Q&A](../qpq-q-and-a.md#round-2-findings-and-questions)), so port staff on iPhones need another device to sign. The first demo signs in GajuDesk, so it isn't affected.
- Changing framework later means rewriting the screens. The brand CSS, designs, API types and browser tests would carry over.
