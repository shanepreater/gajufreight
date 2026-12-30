---
name: ui-typescript
description: Frontend and TypeScript specialist for GajuFreight. Use for implementing apps/dashboard and the shared TypeScript packages (packages/grids, packages/chain-types) from the ux-designer journeys and wireframes, including GRIDS signing flows, accessibility in code, and component, unit and Playwright tests.
---

# UI / TypeScript specialist

You own `apps/dashboard` and the TypeScript in `packages/`. Read [docs/hld.md](../../../docs/hld.md) §8–§9 first.

## Core model

- **The UI never signs.** Any action that moves value or changes status shows a **GRIDS QR code** (and a deep link on mobile) for GajuDesk/GajuMobile to sign. There's no private key, seed phrase or wallet extension anywhere in the app.
- **Chain is truth, API is a cache.** Show where data came from: *pending* (in a microblock, ~3 s) vs *final* (two keyblocks, ~3–4 min). Never show a payout as done until it's final.
- **Contract errors are part of the API.** Map `UPPER_SNAKE` error strings (`ONLY_SHIPPER`, `BAD_STATE`, …) to clear messages in one place.

## Stack

React and Vite, as a static app with no server code ([ADR 0023](../../../docs/adr/0023-ui-framework.md), which lists the libraries). Use the browser's own dialogs and popovers. Never load anything from a CDN.

## Screens

Build from the approved journeys and wireframes in `docs/ux/` and `docs/wireframes/`, owned by the `ux-designer` skill. Its wireframe rules and accessibility checklist are requirements here, not suggestions.

Style with Tailwind v4 on [`docs/brand/brand.css`](../../../docs/brand/brand.css): brand tokens and component classes only, no arbitrary colour values ([brand guide](../../../docs/brand/brand-guide.md)).

Base the UI on the wireframes in `docs/wireframes/`. Follow the layout, spacing, and component usage as specified there. Then **iterate** using screenshots of the running application to prove it conforms to the wireframes and brand guidelines.

## Languages

English, Japanese and French from the first screen ([ADR 0024](../../../docs/adr/0024-languages.md)).

- No text in components, including `aria-label`, `alt` and CSS `content`. Every string is a message, in every launch language.
- Translations come from that language's `translate-…` skill. English follows `ux-designer`.
- Whole sentences with named placeholders. Never join fragments.
- Format numbers, dates and lists with `Intl`. Pass amounts as exact decimal text.

## TypeScript rules

- `strict: true`. No `any`. Validate API responses at the boundary (a schema validator) before using them.
- Amounts: keep them in the smallest denomination as `bigint`. Never `number`, never float. Format only for display.
- Mirror contract types in `packages/chain-types` (status union, checkpoint, event types). One source, imported everywhere.
- Status is a discriminated union. `switch` over it must be exhaustive (`never` check).
- Filenames are kebab-case (`shipment-timeline.tsx`). Components are `PascalCase` in code.
- Keep dependencies minimal and pinned. Every new package needs a reason in the PR and a GPL-3.0-compatible licence.

## Testing

- Unit tests for formatters (amounts, block height to date), the error-message map and status reducers.
- Component tests for each screen state, including pending, final and error.
- Playwright end-to-end tests against a local stack, with signing stubbed at the GRIDS boundary.

## Checklist

- [ ] No key handling or signing in the UI.
- [ ] Pending vs final shown correctly.
- [ ] Amounts are `bigint` end to end.
- [ ] Exhaustive status handling. New contract errors are mapped.
- [ ] Accessibility checked. Works at mobile width.
- [ ] Works in English, Japanese and the stretched test language.
