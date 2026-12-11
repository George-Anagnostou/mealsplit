# Phase 2 plan: from paste to paid, with less typing

Status: **proposal for review**. This is a plan only. Nothing here is built, deployed, or configured yet.
Date: Dec 11, 2026. Author: mealsplit Eng. Decision owner: George.

> **About the name.** `ROADMAP.md` already has a "Phase 2: multi-user foundation". This plan is a
> **personal** Phase 2 for one user. If you approve it, the roadmap's multi-user phase becomes Phase 3
> and freemium becomes Phase 4. Nothing below blocks multi-user later, and nothing builds it early.

## 1. Goal and principles

**End goal:** paste, share, or snap a receipt. Get walked through a short flow: confirm the items,
say who was there, assign by tapping or talking, and send requests. Go from receipt to all
requests sent in **under a minute**, with a record kept for audit.

Principles carried over from Phase 1:

- **The pure parser stays the source of truth.** A model may only *propose text* in the existing
  `[quantity] name signed-unit-price` format. You review it, and `parseReceipt` decides.
- **Models transcribe, code does arithmetic.** The model never computes unit prices or totals. A
  pure, tested converter does.
- **Every proposal reconciles.** It must match the printed subtotal and total, or the flow shows
  exactly where it's off.
- **Offline and local work first.** AI and sync are optional. The app keeps working fully without
  them, as it does today.
- **No silent money movement.** iOS can't send payment requests silently, and we won't try.
- **Nothing reaches production without your merge.** That includes any new server.

## 2. Where we are today (verified on `preview` @ `aca9ce0`)

| Area | State |
|---|---|
| App | Vite 8, React 19, strict TS, Biome, Vitest (coverage gates), Playwright on iPhone WebKit and Pixel Chromium |
| Core | `src/core/{parser,split,money,links}.ts` are pure. Parser is explicit text, one row per line, and every line is an item |
| State | `useReducer` store. `Bill.parsedTotalC` and `selectors.reconcile` exist, but the text parser never fills a printed total (always `null`) |
| Storage | One `Storage` interface over localStorage: versioned envelope v3, migrations, backup key, JSON export/import |
| OCR | tesseract.js 7.0.0 served from our origin and lazy-loaded. Gives editable text with spacing junk (`$ 35 . 49`) |
| Hosting | Static files on the VPS. `preview` deploys preview, `main` deploys production, using environment-scoped SSH keys. CSP `connect-src 'self'` |
| Repo hygiene | 0 open PRs. `preview` is 1 merge commit behind `main` (same tree). 4 fully merged stale branches. `delete_branch_on_merge` is off. No Dependabot, PR template, or changelog |

What hurts today, from the real burrito receipt:

1. **Line totals vs unit prices.** `x 2 $15.00` is a line total, but the parser wants a unit price.
2. **Add-on lines.** `Chicken $6.00` under a burrito belongs to that burrito.
3. **Summary lines.** You have to delete `Subtotal` and `Total` by hand, or they count twice.
4. **OCR junk.** `$ 35 . 49`, tabs, `8.625%` columns.
5. **No proof it's right.** Nothing checks the result against the printed total.

## 3. Receipt formatting: options and decision

### 3.1 One pipeline, interchangeable "formatters"

```text
input (text | image)
  -> Formatter            (normalizer | in-browser model | homeserver model | hosted API)
  -> ReceiptJSON          (strict schema, validated)
  -> toReceiptText()      (pure core: arithmetic, cents, splitting odd remainders)
  -> reconcile()          (pure core: items vs printed subtotal, all rows vs printed total)
  -> review diff          (UI: original | proposed text, highlighted mismatches)
  -> parseReceipt()       (unchanged source of truth)
```

**Why go through JSON instead of having the model write the text format directly:**
- Structured output (an Ollama JSON schema, a llama.cpp grammar, or hosted "strict" mode) makes
  every response schema-valid.
- The arithmetic moves out of the model. Small models are reliable transcribers and unreliable
  at division.
- The same converter serves the heuristic normalizer and every model backend, so it's tested once.

`ReceiptJSON` (sketch, finalized in its own PR):

```ts
interface ReceiptJSON {
  merchant?: string; date?: string;                     // yyyy-mm-dd
  items: { name: string; quantity: number;              // integer >= 1
           lineTotal: string;                           // "15.00", as printed for the whole line
           addons: { name: string; lineTotal: string }[] }[];
  charges: { kind: 'tax' | 'tip' | 'fee' | 'discount'; name: string; amount: string }[]; // signed
  printed: { subtotal?: string; total?: string };
  notes?: string[];                                     // anything the formatter could not place
}
```

Amounts are decimal strings, so float rounding never creates cents. `toReceiptText()` folds
add-ons into the parent (`2x Chipotle Burrito + Chicken + Avocado 12.50`). When a line total
doesn't divide evenly, it emits two rows (`1x … 8.34` and `1x … 8.33`) so the cents always add up.
It drops subtotal and total rows and keeps them only as `printed` for reconciliation. That fills the
existing `parsedTotalC`.

**Review step:** a side-by-side or inline diff of the original and the proposed text. It shows a
reconciliation badge ("Items $34.50 = printed subtotal ✓, total $35.49 ✓") and lists any `notes`.
Accepting the proposal fills the existing source box, and you can still edit it before parsing.
Nothing parses without a tap.

### 3.2 The four options

| | (d) Deterministic normalizer | (a) In-browser model | (b) Homeserver local model | (c) Hosted API via server |
|---|---|---|---|---|
| Typed or pasted text | Good on common layouts | Weak at 0.6–1.7B | **Very good** (4B–8B) | Excellent |
| Screenshots or photos | Uses tesseract text | No (vision models don't fit) | **Good** (VLM reads the image directly) | Excellent |
| iPhone latency | Instant | ~15 s to first token, plus a ~1 GB first download | ~5–20 s on the LAN or tailnet | ~3–10 s |
| Works offline or away from home | Yes | Yes, after download | Only on the tailnet or at home | Needs internet |
| Cost | $0 | $0 | Hardware (see 3.4) plus ~5–15 W | Fractions of a cent per receipt; ~$0 at personal volume |
| Privacy | Stays on device | Stays on device | Stays on your network | Receipt goes to a provider |
| Ops burden | None | Medium (model hosting, crashes) | Medium (a box, updates, backups) | Low (one key on a server) |

**(a) In-browser, checked late 2026:** Safari on iOS has WebGPU now, and WebLLM runs on iPhone.
The hard limit is roughly **1.9 GB per Safari tab**, shared by JS, WASM, and the GPU. iOS kills
the tab without warning when it goes over. Long GPU submits also lose the device (per WebKit bug
311598 and community tests on iOS 27). In practice that means ≤1.7B text models:
- on an iPhone 15 Pro, SmolLM2-135M ran at ~40 tok/s, and LFM2.5-350M's answers were plausible but wrong;
- on an iPhone 16, LFM3-1.7B ran at ~14 tok/s, with the first word after 15 s.

Transformers.js tabs crashed on iPhone. **Verdict: not now.** Quality and stability aren't good
enough for money, and vision is out of reach. We can revisit once WebKit raises the limits.

**(b) Homeserver, recommended model families (late 2026, Ollama tags):**

| Role | First choice | Alternatives | Notes |
|---|---|---|---|
| Screenshot or photo → JSON | `qwen3-vl:8b-instruct` (~6 GB Q4) | `gemma4:12b-it-qat`, `qwen2.5vl:7b` (slower, very accurate) | Use the **instruct** tag. The default `qwen3-vl` tags "think" even with `think:false` and can burn the whole output budget |
| Fast OCR stage (optional) | `glm-ocr` (~2.7 GB, ~3 s/page) | tesseract (already in the app) | OCR to text, then the text model. Faster than a VLM and comparable on printed text |
| Text → JSON | `qwen3:4b` instruct (2507) | `gemma4:e4b`, `llama3.2:3b` (fast, weaker) | Run with a JSON schema in `format`. Keep the few-shot prompt prefix byte-identical so the KV cache hits |

**Runtime:**
- **Ollama** is the simplest choice: schema-constrained output, model management, and `keep_alive`.
  Never expose its port, because it has no auth. Our small API sits in front.
- llama.cpp `llama-server` is leaner, with GBNF grammars and more manual setup. It's a fine swap later.
- vLLM targets multi-user GPU serving and is overkill here.

Model choice is **decided by an eval, not vibes**. We'd build a fixture set of 20–30 of your real
receipts (text and images) with the expected text. The score is the reconciliation pass rate plus
an exact diff on item rows.

**(c) Hosted fallback:** this goes through the same server endpoint with the key in server
config, never in the client or repo. It runs **only when you opt in**, either per receipt or as a
setting, and the app shows which formatter produced the draft. Good for hard photos while away
from home if the tailnet is down. Adding the key means adding a secret, so it needs your explicit
go-ahead.

**(d) Deterministic normalizer (pure, `src/core/normalize.ts`):**
- repair spacing (`$ 35 . 49` → `35.49`);
- strip tab and percent columns (`Sales Tax 8.625% $2.54` → `Sales Tax 2.54`);
- classify summary lines (subtotal, total, balance, change, card, auth) as `printed` instead of items;
- tag tax, tip, fee, and discount words;
- treat `name x N $line` as a line total;
- fold add-ons into the previous item when the line is indented, starts with `+`, `Add`, `Extra`,
  `No`, or `Sub`, or costs $0.

Where it can't be sure (unindented add-ons such as `Chicken $6.00`), it offers a one-tap "attach to
item above" in the review step instead of guessing. It emits the same `ReceiptJSON`, so it shares
the converter, reconciliation, and diff UI, and it's free, instant, and offline.

### 3.3 Decision: a staged path

1. **Stage A (no model):** normalizer, `ReceiptJSON`, converter, reconciliation, and diff review.
   This fixes all five pain points for pasted text and builds the eval harness.
2. **Stage B (homeserver):** a small server with Ollama behind it. Text goes to `qwen3:4b`, images
   go to `qwen3-vl:8b-instruct`. Reached over Tailscale. Falls back to Stage A when unreachable.
3. **Stage C (optional):** hosted API fallback on the same endpoint, opt-in. Only if Stage B's eval
   or your away-from-home use shows a need.

### 3.4 Hardware tiers (measured community numbers, Q4 quantization)

| Tier | Example | Text model (4B) | Vision (8B VLM, one receipt) | Idle power | Verdict |
|---|---|---|---|---|---|
| CPU-only | Existing NUC or old PC, 16–32 GB | ~8–15 tok/s, ~30–60 s per receipt | 1–3+ min | 10–30 W | Text only. Fine to prototype on |
| **Apple Silicon** | **Mac mini M4, 16–24 GB** | ~33–36 tok/s gen, ~350–420 tok/s prefill → **~5–10 s** | **~10–25 s** | **~5 W** | **Recommended**: quiet, cheap to run, 24 GB holds both models |
| Small GPU box | RTX 3060 12 GB / 5060 Ti 16 GB, Linux | ~60–100 tok/s → ~2–5 s | ~5–15 s | 40–80 W | Faster, but noisier and more Linux and driver upkeep |

A typical receipt is ~300–600 prompt tokens (plus a cached ~800-token few-shot prefix) and
~200–400 output tokens of JSON. The bottleneck is decode, so a 4B model on an M4 feels like a 5–10 s
wait. Show a spinner and let the normalizer's draft appear instantly while the model works.

### 3.5 Reaching the homeserver securely

| Option | How | Pros | Cons |
|---|---|---|---|
| **Tailscale (recommended)** | Tailscale app on iPhone and homeserver. `tailscale serve` gives `https://mealsplit.<tailnet>.ts.net` with a real cert | Nothing public. Device identity is the auth. Zero port forwarding | AI and sync only work while Tailscale is on (it can stay on) |
| Plain WireGuard | Self-managed keys | No third party | More setup, no auto-TLS or MagicDNS |
| Public behind VPS | nginx on the VPS proxies over a tunnel to home, with passkey or token auth | Works without a VPN app | Internet-exposed. We'd own auth, rate limits, and abuse handling |

The PWA stays on the VPS at `mealsplit.georgeanagnostou.com`. It calls the tailnet URL with CORS
locked to our origins, and the nginx CSP adds that one host to `connect-src`. On top of the tailnet,
the API also requires a long random **device token**, stored in the app and rotatable, as a second
lock.

## 4. Persistence: contacts, history, receipt images

### 4.1 Options

| | Local-first (IndexedDB) | Small server API (homeserver) |
|---|---|---|
| Stores | State as today, plus receipt image blobs and audit records in IndexedDB | SQLite (WAL) plus image files on disk, with the client keeping a local cache |
| Devices | One (plus manual export/import) | Phone, laptop, anything on the tailnet |
| Loss risk | Clearing Safari data or iOS eviction. Use `navigator.storage.persist()` (Home Screen apps are exempt from Safari's 7-day eviction) | Server disk. Mitigated by nightly backups |
| Work | ~3 small PRs | ~5–7 PRs plus ops |
| Fits | Now | Once the homeserver exists for AI anyway |

**Decision: both, in order.**
1. Local-first now: IndexedDB for images and audit records, plus `persist()`, plus an export
   bundle and a "last backup N days ago" nudge.
2. Sync to the homeserver API in Stage B, reusing the same box as the model.

### 4.2 How the storage abstraction extends

- Keep `Storage` (small synchronous state) as is. Add a sibling **`BlobStore`** interface
  (`put/get/delete/list`) with an IndexedDB implementation and an in-memory fake for tests.
- Add an **`AuditRecord`** per bill: the image id(s), raw input text, OCR text, formatter id and
  model version, `ReceiptJSON`, the accepted text, the reconciliation result, and timestamps.
  History entries reference it by id.
- Envelope v4 adds `receiptIds` to bills and meals. The migration from v3 is additive.
- The export becomes a bundle: the JSON plus images, as a `.zip` via a tiny pure zip writer. JSON-only
  import keeps working.
- Images are downscaled to ~1600 px WebP or JPEG (~200–400 KB). 100 receipts take ~40 MB.
- A `SyncAdapter` later wraps both stores. Each record has a stable id plus `updatedAt`, merged
  last-writer-wins (one user, a few devices). The UI doesn't change.

### 4.3 Server API (Stage B): Go, SQLite, files

- **Go** (stdlib `net/http`, pure-Go SQLite), one binary, matching `bookmarks`. Either Go or Node
  would work; Go keeps the server tiny and dependency-light.
- **Endpoints:** `POST /format` (text or image → `ReceiptJSON`), `GET/PUT /sync` (records since a
  cursor), `PUT/GET /blobs/:id`, `POST /inbox` (for Shortcuts, see §5), and `GET /health`.
- **Auth:** tailnet-only listener plus the device token. Passkeys only if it ever goes public.
- **Backups:** Litestream streams SQLite to the VPS or object storage, plus a nightly restic run of
  the image directory. We test a restore once in a runbook.
- **Monitoring:** `/health` checked by a free uptime monitor or a cron on the VPS, and a disk-space
  alert.
- **Placement:** a monorepo `server/` folder with its own CI job, sharing the `ReceiptJSON` schema
  file. Deploys are manual (`make deploy` to the homeserver) until you approve automation. It never
  deploys from CI by default.

### 4.4 Contacts

- **iOS Contacts Picker API:** Safari still ships it only behind an experimental flag (checked
  late 2026). Not usable, so we feature-detect and use it if it ever ships.
- **vCard import (recommended):** in Contacts, select people, Share, then Save to Files, and pick the
  `.vcf` in mealsplit. A pure `parseVCard()` reads name and phone. You add the Venmo handle once.
- **From history:** "People you've split with" gives one-tap chips on the who-was-there step,
  sorted by recency and frequency.
- **Groups:** save "Brunch crew" as a set of friends, applied in one tap.

## 5. Intake and the guided flow

### 5.1 Getting a receipt in

| Path | iOS status (late 2026) | Plan |
|---|---|---|
| Paste text | Works | Big "Paste" button. `navigator.clipboard.read()` also takes **images** (screenshots) with a tap |
| Photo or screenshot picker | Works | Existing input. The image is kept for audit |
| PWA **Web Share Target** | **Not supported** on iOS Safari (WebKit position: neutral) | Can't be in the share sheet directly |
| **iOS Shortcut** in the share sheet | Works | "Split with mealsplit": takes an image or text, `POST /inbox` to the homeserver, then opens `mealsplit…/?inbox=<id>`. Needs Stage B. A text-only version without a server can pass the text in the URL fragment |
| Telegram or iMessage bot | iMessage bots aren't practical. Telegram is feasible on the server | Defer. Payment links still need the phone, so in-app is smoother |

### 5.2 One guided screen ("Split" flow)

A chat-like single column that replaces the step bar for new bills. The step bar stays for editing.

1. **Receipt:** paste, snap, or arrive from a Shortcut. The normalizer draft shows instantly, and
   the AI draft replaces it when it's ready. Shows the reconciliation badge and diff, then **Use this**.
2. **Who was there:** chips from recent people and groups.
3. **Assign:** tap as today, or **type or dictate** "Alex had the chicken burrito, Sam and I split
   the avocado one, tax and tip for everyone".
   - The text model turns this into proposed `who` changes, which a deterministic name and item
     matcher can also do for simple phrases.
   - Proposals show as a highlighted diff, and you confirm.
   - iOS keyboard dictation works, so no speech API is needed.
4. **Review:** per-person totals that reconcile with the receipt.
5. **Send:** see 5.3.

### 5.3 Reimbursement messages

- **What exists:** Venmo charge links (with a `venmo://` fallback), Apple Cash via a prefilled `sms:`,
  and copyable Zelle text.
- **"Send all" queue:** opens person 1's Venmo request. When you return to the app, it marks them
  *sent* and offers **Next: Sam ($14.20)**. One tap per person, with no retyping.
- **Group text option:** one prefilled iMessage to everyone, with each person's line and your
  handles.
- **Tracking:** sent and paid checkmarks per person in history, with a later "remind" button that
  reopens the same message.
- **Not possible on iOS, by design:** sending a text or Venmo request without your tap, reading
  whether someone paid, or background sending from a PWA. A server could send SMS via Twilio, but
  that adds cost, a secret, and messages from a number that isn't yours. Not recommended.

## 6. Process: durable and automatic, never auto-production

| Item | Proposal | Needs your OK |
|---|---|---|
| Stale branches | Delete `ci/branch-deploy`, `deploy/vps`, `feature/simple-receipt-parser`, `release/preview-parser` (all fully merged) | Yes (deletion) |
| Auto-delete head branches | Turn on `delete_branch_on_merge`. `main` and `preview` are protected from deletion already | Yes (repo setting) |
| Merge-back main → preview | A workflow on push to `main` checks whether `preview` lacks `main`'s commit. If so, it opens or updates a `sync/main-to-preview` PR. Caveat: PRs opened with the default `GITHUB_TOKEN` don't trigger required checks. Options: (1) the workflow only **reports** the drift (job summary or issue) and I open the PR, no secret needed; (2) a GitHub App token opens it so checks run, which adds a secret. Recommend (1) | Yes for (2) |
| Release checklist | `.github/PULL_REQUEST_TEMPLATE/release.md` covers what changed, preview tested on iPhone, storage migration risk, rollback note, and merge-back done | No |
| PR template | Summary, why, how tested, what to try on iPhone, core purity checklist | No |
| Changelog and versions | `CHANGELOG.md` (Keep a Changelog). Bump `package.json` and tag `vX.Y.Z` on each promotion to `main`. `release.json` already stamps the commit, so add the version. The app shows the version in Data | No (tags at promotion, by me, after your merge) |
| Dependabot | Weekly **grouped** npm and GitHub Actions updates, targeting `preview`. Exact pins kept. Actions pinned to SHAs. No auto-merge | Yes (enabling it is a repo config file, but merging its PRs deploys preview) |
| Uptime check | Scheduled workflow `curl`s both URLs and the `release.json` commit. It fails loudly and never deploys. Note: GitHub disables schedules after 60 days without repo activity | No |
| Server ops (Stage B) | Runbook in `docs/SERVER.md`: install, Tailscale, Ollama models, systemd unit, Litestream and restic, restore drill, and token rotation | Setup is yours or approved |

**The rule stays:** feature branch, PR to `preview` (deploys preview on your merge), then a release
PR `preview` → `main`. Your merge is the production approval. No workflow merges, promotes, or
deploys production on its own.

## 7. Architecture (target, end of Stage B)

```mermaid
flowchart LR
  subgraph iPhone
    SC[iOS Shortcut<br/>share sheet] -->|POST /inbox| API
    PWA[mealsplit PWA<br/>React + pure core]
    IDB[(IndexedDB<br/>state, images, audit)]
    PWA <--> IDB
    PWA -->|venmo:// sms: copy| PAY[Venmo / Messages / Zelle]
  end
  subgraph VPS[Vultr VPS: public]
    NG[nginx: static PWA<br/>prod + preview]
  end
  subgraph Home[Homeserver: tailnet only]
    API[mealsplit-server Go<br/>/format /sync /blobs /inbox]
    DB[(SQLite WAL)]
    FS[(receipt images)]
    OL[Ollama<br/>qwen3:4b, qwen3-vl:8b-instruct]
    API --> DB & FS
    API -->|localhost| OL
  end
  GH[GitHub Actions<br/>checks + preview/prod deploy] -->|SSH, env-scoped keys| NG
  PWA -->|HTTPS load| NG
  PWA <-->|Tailscale HTTPS + device token| API
  API -.->|opt-in fallback| HOST[Hosted API]
  DB -.->|Litestream / restic| BK[(Backups on VPS or object storage)]
```

## 8. Milestones (each item is one small PR, reviewed on preview)

**M0: process (no app change)**
1. PR template, release template, and `CHANGELOG.md` (version 1.1.0 for what's shipped).
2. Uptime and merge-back drift report workflow (read-only, no secrets).
3. Dependabot config (grouped weekly, targets `preview`). *After your OK on §6.*

**M1: Stage A formatting (pure core first)**
1. `ReceiptJSON` type, validator, and `toReceiptText()` with tests (odd cents, add-ons, quantities).
2. `reconcile()` against printed subtotal and total, and wiring `parsedTotalC`.
3. `normalize()` heuristics plus a fixture-based eval set (start with the burrito receipts).
4. Review diff UI: proposed vs current, reconciliation badge, attach-to-above, Use this.

**M2: local persistence and audit**
1. `BlobStore` (IndexedDB) plus `navigator.storage.persist()`.
2. Attach the receipt image and `AuditRecord` to bills and history (envelope v4 migration).
3. Export and import bundle (zip) plus a backup-age nudge.

**M3: people and sending**
1. vCard import plus recent-people chips and saved groups.
2. "Send all" queue, sent and paid tracking, and the group text option.

**M4: homeserver (Stage B), after your hardware answer**
1. `server/` skeleton: Go, `/health`, token auth, CI job, runbook (no deploy).
2. `/format` text path via Ollama with a JSON schema. Run the eval and compare with the normalizer.
3. `/format` image path via the VLM. Client `Formatter` setting (Auto / On-device only).
4. CSP and CORS update for the tailnet host. *nginx config change, deployed only via your merge.*
5. Sync (`/sync`, `/blobs`), Litestream and restic, restore drill.

**M5: guided flow**
1. Single-screen Split flow (reuses the existing reducer actions).
2. Talk-to-assign: deterministic matcher, then a model fallback with confirm.
3. Shortcut intake via `/inbox` plus a docs page with the Shortcut recipe.

M0–M3 need no server, no secrets, and no new hosting. They're useful on their own.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Model invents or misreads an amount | Schema output, code-side arithmetic, reconciliation against printed totals, mandatory diff review, and the eval gate before switching models |
| iOS evicts IndexedDB or you clear Safari data | Home Screen install, `persist()`, backup nudge, and sync in Stage B |
| Homeserver down or off the tailnet | The normalizer always works. The AI is optional. Sync queues locally |
| Ollama tag drift (e.g. thinking variants) | Pin model digests in the runbook. The eval reruns on upgrade |
| Storage v4 migration breaks old data | Additive migration, fixtures and tests for v1 to v4, and the backup key as today. Rollback caveat noted in the release PR |
| Scope creep into multi-user | Ids and `updatedAt` everywhere (cheap and future-proof), but no accounts, roles, or sharing yet |
| Public exposure of the server | Tailnet-only by default. Going public is a separate decision with passkeys and rate limits |
| Extra ops burden | One box, one binary, one runtime, and a written runbook. Model updates are deliberate, not automatic |

## 10. Questions for George (these change the plan)

1. **Hardware:** what could be the homeserver today (any Apple Silicon Mac and its RAM, a GPU PC,
   a NUC)? If nothing fits, are you OK buying a Mac mini M4 with 24 GB (~$800–1,000)?
2. **Privacy:** may receipt text or images ever leave your network, through an opt-in hosted
   fallback for hard photos or when away from home? Or should everything stay local, always?
3. **Network:** is it OK to keep Tailscale on your iPhone, so AI and sync only work over the tailnet?
   Or do you need the server reachable publicly behind auth through the VPS?
4. **Surface:** is the in-app guided flow plus an iOS share-sheet Shortcut the right "chat"? Or do you
   specifically want a messaging bot (Telegram) as the front door?
5. **Friends:** will friends ever get anything beyond a text, like a read-only "what I owe" link or
   accounts? A yes only changes ids and sync design now. Nothing gets built for it.
6. **Repo housekeeping:** OK to delete the 4 merged branches, turn on auto-delete of head branches,
   and add Dependabot (PRs target `preview`, never auto-merged)?
