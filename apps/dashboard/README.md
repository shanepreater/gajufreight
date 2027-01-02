# Dashboard

The GajuFreight web app: React and Vite, served as static files ([ADR 0023](../../docs/adr/0023-ui-framework.md)), in English, Japanese and French ([ADR 0024](../../docs/adr/0024-languages.md)). It never holds a key: people sign in their own wallet (hard rule 1).

## Run it

`infra/local/start.sh`, from the repo root, starts everything ([local stack](../../infra/local/README.md)):

| Address | What it is |
| :--- | :--- |
| <http://localhost:3001> | **Practice mode.** The same screens on a pretend chain kept in your browser. No wallet, network or money. Purple, with a banner that can't be dismissed. "Start again" resets it |
| <http://localhost:3000> | **The testnet demo.** Real signatures, on testnet, through the local API |

To work on the app, run one from here instead of its container (stop that container first, as they use the same port):

```sh
npm ci
npm run practice   # http://localhost:3001, reloads as you edit
npm run dev        # http://localhost:3000, using the API on port 8000
```

Open the menu at the top right to change language, or to act as any of the [demo's companies](../../demo/README.md). Each tab keeps its own, so you can have the shipper in one and the forwarder in another.

## Check it

```sh
npm run check      # types and lint, including text that isn't translatable
npm test           # logic, every message in every language, screens, and the build
npm run test:serving  # security headers, caching and logs of the image's Caddy (needs Docker)
npm run e2e        # the journey in a real browser: each language, longer text, phone and desktop
```

CI runs all but the last. Run `npm run e2e` before you push: it uses practice mode on port 3001 if that's running. With the local stack up that's the container, so the security policy is tested too. Pictures of each screen, light and dark, go in `test-results/`. The first time, run `npx playwright install chromium`.

For pictures of particular pages, such as for a PR, run practice mode, then this from the repo root:

```sh
npm start --prefix scripts/pictures -- http://localhost:3001 / /coming-soon/join/company
```

Each page is taken in every language and with longer text, on a desktop and a phone, into `scripts/pictures/screenshots/`. It lists anything that runs off the screen or that the browser complains about. Look at them before you publish them.

## Where things are

| Folder | What it holds |
| :--- | :--- |
| `src/screens/` | One file per page |
| `src/coming-soon/` | Designed screens that don't work yet, as examples. Every control sits in a disabled fieldset, and nothing there may call the API. When a screen is built for real, take it out |
| `src/ui/` | Shared parts: the shell, languages, amounts and dates, and what a shipment's state means for each company |
| `src/api/` | What the API sends, checked as it arrives |
| `src/messages/` | Every word, one file per language. Follow the [translation guide](../../docs/ux/translation-guide.md) |
| `src/practice/` | Practice mode. `#mode` picks it or `src/live-mode.ts` at build time, so a normal build has none of it, and a test checks that |

- **Only final money is "paid".** Before that it's "releasing".
- **Amounts are `bigint`,** in the smallest unit, and are formatted only for display.
- **Dates come from block heights,** at about 3 minutes each, so a deadline shows both.
- **There's no QR code yet.** You open or copy the link on the machine that runs GajuDesk.
