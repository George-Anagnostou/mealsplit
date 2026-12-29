# mealsplit

A tiny web app for splitting a food bill with friends and requesting payment. On the public static sites, everything (your details, friends, current bill, recent meals) stays in your browser's localStorage.

**[Run your own Mealsplit](server/README.md)** with one Go binary, the built frontend and SQLite. Use localhost for a single computer or Tailscale Serve for your personal devices. Private mode checks one Tailscale login. The public deployment serves static files only.

![mealsplit on a phone](screenshot.png)

## What it does

1. **Receipt**: enter one row per item in the format below, or scan/upload a photo to extract text. OCR runs on your device via [tesseract.js](https://github.com/naptha/tesseract.js); the photo never leaves the phone. Format the extracted text, then choose **Parse text**. Parsed rows are read-only: edit the source and reparse to make corrections.
2. **People**: save friends (name, Venmo username, phone/email for Zelle/Apple Cash). You ("me") are never charged.
3. **Assign**: tap a row, then tap who shares it. Shared rows split evenly, including fractional quantities and negative credits. Three $10 burgers assigned to two friends remain one row, with 1.5 burgers / $15 allocated to each.
4. **Split**: per-person breakdown plus:
   - **Request on Venmo**: `https://venmo.com/?txn=charge&audience=private&recipients=USER&amount=X.XX&note=…` (and a `venmo://paycharge` app link as fallback)
   - **Text · Apple Cash**: opens Messages with a prefilled `sms:` message
   - **Copy · Zelle** / **Copy message**: clipboard text (Zelle has no request deep links)
   - **Copy summary for the group**
   - **Save to history**: keeps this meal in the list on the History tab
5. **History**: reopen or duplicate saved meals. Static mode keeps the last 20 on the device, with export, import and clear. Server mode keeps all saved meals, tracks payments and supports exporting server records and deleting individual meals.

Every row uses the same allocation rule. Tax, tip, fees and discounts are ordinary names, not special adjustments. Cents use the largest-remainder method (including negative amounts), so shares reconcile to the **draft subtotal**. That amount is calculated from the entered rows, not verified against a receipt.

## Input format

**Fast path:** save friends once in People. Paste these rows and tap **Review requests**:

```text
Soup 10 | Sam
2x Taco 4 | Me, Alex
Tax 1.80 | Me, Sam, Alex
Tip 3 | Me, Sam, Alex
```

Every row needs an explicit list if any row uses `|`. Use `Me` for yourself,
unique saved names (case insensitive) or `@handle` to disambiguate. Review the
amounts and destinations before sending. The first individual request action on
a fully assigned live draft saves the meal. Confirm in the payment app, then
mark Requested or Paid in History. Opening a link cannot tell us whether you sent it.
Use **Format & AI prompt** for a reusable formatting instruction. The prompt
contains no address book data. For plain rows, **Parse & choose people** lets
you split equally with the selected group or continue to manual assignment.

### Plain rows

```text
[quantity] name signed-unit-price
```

For example:

```text
3x burger $10.00
1 fries 3
tip $3.22
discount -$2
```

This produces a **$34.22 draft subtotal**. The burgers cost $10 each, $30 for the row.

- Quantity is an optional positive whole number: `2`, `2x`, or `2×`. Default: `1`.
- A name is required; it can contain spaces. Numeric-leading names are currently ambiguous: use `1 7 Up 3` for one drink named “7 Up”.
- Prices are **unit prices**, with optional `$` and zero to two decimal places: `3`, `3.5`, `3.50`. Negative forms include `-3`, `-$3`, and `$-3`. Zero-price rows are kept.
- No reserved labels: `tip`, `tax`, `discount`, `total`, and `Visa` are all ordinary rows. Remove printed subtotal/total/payment lines to avoid counting them twice. Enter percentages as calculated dollar amounts instead.
- There is no cross-line pairing, OCR repair, or automatic classification. Malformed nonempty lines produce errors with line numbers. A partial parse never replaces a draft.
- After changing the text, reparse before assignment or payment. A successful reparse resets row assignments; **Undo** restores the previous draft, source and assignments.
- All calculated amounts are drafts. Review them against the receipt yourself.

The complete parser is [`src/core/parser.ts`](src/core/parser.ts). OCR only supplies editable source text; it does not automatically create items.

## Develop

Vite + React + TypeScript (strict). Needs Node 20 or newer.

```sh
npm ci            # install the exact locked versions
npm run dev       # dev server at http://localhost:5173
npm run check     # typecheck + lint (Biome) + unit tests with a coverage floor (Vitest); run before pushing
npm run build     # production build into dist/ (any static host works)
npm run preview   # serve dist/ locally, including the service worker
```

On iPhone: open the served page, then Share → Add to Home Screen. The service worker only registers in production builds (`build` + `preview`), so dev reloads are never cached. Service workers need HTTPS (or localhost), so over plain `http://` on your LAN the app works but not offline or installed. [`docs/TRY_ON_IPHONE.md`](docs/TRY_ON_IPHONE.md) has the exact steps to try a build on a phone, including a local HTTPS option with no hosting and no secrets.

Other scripts: `npm run test:e2e` (see below), `npm test`, `npm run test:coverage`, `npm run test:watch`, `npm run typecheck`, `npm run lint`, `npm run format` (Biome auto-fix).

CI (`.github/workflows/ci.yml`) runs typecheck, lint, unit tests, deploy checks and browser tests on every pull request. Successful pushes to `preview` or `main` deploy the tested build to that environment on the VPS. See [the release workflow](docs/RELEASES.md) for branches, promotion, rollback and preview DNS/TLS setup.

## Deploy

The app is hosted at `https://mealsplit.georgeanagnostou.com` as static files behind nginx. `preview` deploys to `https://preview.mealsplit.georgeanagnostou.com`; merging `preview` into `main` releases to production after checks pass. Manual `make deploy` and `make rollback` remain available. See [`docs/RELEASES.md`](docs/RELEASES.md) for routine releases and [`docs/DEPLOY.md`](docs/DEPLOY.md) for server details.

## Test

Vitest covers the pure core and the state and storage layers: reducer actions, history cap, migrations from older fixtures in `src/storage/__fixtures__/`, corrupt and future data, export/import, save failures, shared signed rows, penny reconciliation, and legacy adjustment calculations. It also covers the text parser, link/message builders, and money formatting. Tests sit next to the code as `*.test.ts`. `npm run test:coverage` enforces coverage thresholds (see `vite.config.ts`).

Parser tests cover unit quantities, integer/decimal/signed prices, literal names, explicit errors, overflow, and fractional allocation with credits. Older raw receipt fixtures are examples of layouts that need manual formatting; passing synthetic OCR tests is not a claim of real-world receipt recognition accuracy.

### End-to-end smoke test

Playwright drives a production build (Go 1.27.3+ required, disposable database on port 4173, started automatically) on an iPhone 14 profile in **WebKit**, plus a Pixel 7 profile in Chromium. It walks Example → friends → assign (with fractional quantities and credits) → Split, checks Venmo amounts, draft-only copy, read-only rows, invalid/stale input, signed-price persistence, the manifest, offline scanning and the update flow.

```sh
npx playwright install --with-deps webkit chromium   # once; --with-deps needs sudo on Linux
npm run test:e2e
npm run test:e2e -- --project=iphone-webkit          # one browser
npx playwright show-report                           # after a failure
```

`e2e/storage.spec.ts` seeds old v1 localStorage and checks it migrates, then covers history (save, re-open read-only, duplicate, static hosting and server storage beyond 20 meals), New bill keeping friends ticked, corrupt and future data, a full-storage notice, tab persistence, and export, import and clear all.

`e2e/flow.spec.ts` covers the step bar and Back/Next, multi-select and "everyone" assignment, undo, unassigned warnings, source-only corrections, and a 44px tap-target check. `e2e/a11y.spec.ts` runs `@axe-core/playwright` (pinned) on every step in light and dark.

`e2e/payments.spec.ts` covers zero and negative net shares, unassigned credits, and draft labeling.

### Payments and manual checks

- Nobody who owes $0 or less gets a Venmo, Apple Cash or Zelle request; their card says so instead. Links are built from cleaned input (Venmo username, phone number, note) and always percent-encoded.
- Negative rows are not capped. A negative net share is shown as a credit and never produces a payment request.
- The draft subtotal is calculated from all rows. It does not claim to match the printed receipt.
- Real-phone checks (Venmo deep links, Messages, Add to Home Screen, offline, dark mode) are in [`docs/IPHONE_CHECKLIST.md`](docs/IPHONE_CHECKLIST.md).

## The flow

One step bar across the top (Receipt → People → Assign → Split) shows where you are and what is done. **Back / Next** sit at the bottom, in thumb reach; History and New bill are in the header, since they are not steps. A bottom tab bar would have repeated the step bar, so there is one control, not two.

- **Assign:** tap an item, then tap who had it. **Select several** lets you tap more items first, so one tap on a person applies to all of them (a person is shown as "mixed" when only some of the items have them). **All** on a row splits that item among everyone; **Split the rest among everyone** and **Everyone shares everything** do it in bulk.
- **Undo:** assignment changes and successful reparses can be undone (a toast or **↶ Undo**, last 30 steps). Reparse undo restores the matching source text too. Undo history is in memory only.
- **Unassigned items** are flagged on Assign (Next becomes **Split anyway**) and on Split. Unassigned charges or credits are excluded from individual shares.
- **Source-only editing:** parsed rows and draft amounts are read-only. Reparsing replaces all rows and clears legacy adjustment overrides.
- **Accessibility:** semantic buttons and labelled inputs, `aria-current="step"` on the step bar, focus moves to the step heading when you change step, visible focus rings, 44px minimum tap targets, AA colour contrast in light and dark, iPhone safe-area insets, and `prefers-reduced-motion`. An axe scan runs on every step in both themes (`e2e/a11y.spec.ts`).

## Saved data

On static hosts, all of it lives on your device, in `localStorage`, and only `src/storage/` touches it (a unit test enforces that).

- **What is kept:** payment details, saved friends, current input and parsed draft (including quantities, signed unit prices and assignments), the last 20 meals, and the current step. Undo history is not saved.
- **New bill** saves the current bill to history (empty bills are skipped) and starts a fresh one **with the same friends ticked**: the same people usually eat together, so you only change what is different. Friends are never removed by a new bill.
- **History** keeps one entry per bill (saving again updates it), newest first, capped at 20. Each meal remembers the friends who were there, so it still reads correctly if you delete a friend later.
- **Format:** a versioned envelope `{ "version": 3, "data": { me, people, bill, history, tab } }` under `mealsplit`. Version 3 preserves signed prices, quantity metadata and the source snapshot. Versions 1 and 2 remain readable.
- **Older bills:** existing line amounts, assignments, and legacy adjustment calculations are preserved, including in history. We do not infer quantities from old display names or multiply old line totals. A successful reparse explicitly switches the bill to the new format.
- **Upgrading from v1:** the old unversioned `mealsplit.v1` key is read once and migrated. It is left in place as a rollback copy and ignored once the new key exists.
- **Bad data never crashes the app.** If saved data is corrupt, or comes from a newer version of the app, a copy is stored under `mealsplit.backup`, the app starts fresh, and a dismissible notice says so (the copy can be downloaded from History → Your data).
- **If saving fails** (storage full, private mode) a small dismissible notice says changes aren't being kept and suggests exporting.
- **Export / import:** Export downloads `mealsplit-YYYY-MM-DD.json` (`{ app, version, exportedAt, data }`). Import validates and migrates a file (older versions are fine, newer ones are refused), shows what it contains, and asks before replacing anything. **Clear all data** asks first, then wipes every key and resets.

## Layout

```
index.html                  Vite entry
public/                     manifest and home-screen icons (copied as-is)
src/pwa/                    registers the service worker and shows the update prompt; tests for the worker
src/core/                   pure logic, no DOM or storage; fully unit-tested
  money.ts                  integer-cent helpers
  split.ts                  split math (largest-remainder allocation)
  parser.ts                 receipt text → items + totals
  links.ts                  Venmo / sms: links and message text
src/state/                  app state: types, defaults, pure reducer and selectors, history rules, React context
src/storage/                the only code that touches localStorage: migrations, export/import, adapter
src/ocr/                    photo → text (tesseract.js, loaded on demand; plan.ts is the pure, tested part)
build/                      Vite plugins (copy and verify the OCR files; write sw.js), sw.template.js, the no-CDN scan
src/ui/                     React components: one view per tab, plus small shared pieces
src/main.tsx  src/styles.css
e2e/                        Playwright tests (playwright.config.ts at the root)
deploy/nginx/               nginx site for the VPS
scripts/                    deploy.sh (+ its server half and tests); see docs/DEPLOY.md
```

## Offline and install (PWA)

- **Offline after one visit.** The build writes `dist/sw.js` from `build/sw.template.js` with the exact list of hashed files in the build (`build/pwa.ts`, no dependencies). The worker downloads all of them when it installs, so one visit is enough. It never stores an error, a partial or an opaque response, and a failed download fails the install instead of leaving a half shell.
- **Fast, and kept fresh.** The shell is served from the cache first. The browser checks for a new `sw.js` in the background (and whenever the app comes back to the foreground). The new worker waits: a small "Update available. Your bill is saved." bar offers **Reload** or **Later**. Nothing changes under you mid-bill. Cache names carry the build version, and old caches are deleted when the new worker activates.
- **Scanning offline.** The OCR files (about 7 MB, one wasm engine per device) are cached the first time a scan loads them, in their own cache that survives app updates. After one scan online, scanning works offline. They are not precached, so people who never scan never download them.
- **Install details.** The manifest has an `id`, `display: standalone`, separate `any` and `maskable` icons (the maskable one keeps its artwork inside the central 80% circle), an apple-touch-icon, and light and dark `theme-color`. The iOS status bar style is `default` (an opaque bar that iOS themes light or dark, so nothing needs safe-area handling; `black-translucent` would put white text over the light theme). There are no launch ("splash") images: iOS shows a plain screen while the app starts, and a set per device size is a lot of files for little gain. Both are checked on a real phone in [`docs/IPHONE_CHECKLIST.md`](docs/IPHONE_CHECKLIST.md).
- **Regenerate the maskable icon:** `python3 build/make-maskable-icon.py` (needs Pillow).

## Limits

- OCR accuracy depends on the photo. Format and correct its text before parsing; the app does not verify amounts against the receipt.
- Apple Cash and Zelle can't be pre-filled as requests. The app gives you ready-to-send text instead.
- Venmo's link format is unofficial/historical; if it stops prefilling, use the app-link fallback or the copied message.

## Receipt scanning (OCR)

Scanning runs [tesseract.js](https://github.com/naptha/tesseract.js) 7.0.0 on the device. Nothing is sent anywhere, and nothing is loaded from a CDN.

- **Lazy.** The library, worker, wasm engine and language data load only when you pick a photo. The main bundle only holds a small dynamic import. They are cached on first use, so a scan works offline after one online scan (see Offline and install above).
- **Same origin.** `/ocr/worker.min.js`, `/ocr/core/*.wasm.js` and `/ocr/lang/eng.traineddata.gz`. tesseract.js picks the fastest engine the browser can run (relaxed SIMD, SIMD, then plain wasm) from `/ocr/core/`.
- **Copied at build time, not committed.** `build/ocrAssets.ts` (a small Vite plugin) copies them out of `node_modules`, so they exist in `dist/` and in the dev server but not in git. Each file is checked against a pinned SHA-256, so a changed dependency fails the build. To upgrade, change the exact versions in `package.json`, build, and update the hashes it reports.
- **Model.** `tessdata_best` English, integer-quantized (2.9 MB). It is the same model tesseract.js uses by default, and it is a better read of faded thermal paper than the "fast" model for a similar size.
- **Photos.** Large photos are shrunk before OCR (long side at most 2200 px), EXIF orientation is applied, and the image is converted to greyscale with the contrast stretched. iOS converts HEIC to JPEG itself when an input says `accept="image/*"`.
- **Guard.** `src/ocr/offline.test.ts` and `e2e/offline.spec.ts` fail if a CDN URL appears in `src/`, `index.html`, `public/` or the build output. `e2e/ocr.spec.ts` runs real OCR on a synthetic receipt and checks that every request stays on this origin.
- **Regenerate the test receipt:** `python3 e2e/fixtures/make-receipt.py` (needs Pillow and DejaVu Sans Mono).

Licenses are in [NOTICE.md](NOTICE.md) and are also served at `/ocr/licenses/`.
