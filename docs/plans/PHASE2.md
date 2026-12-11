# Phase 2 plan: paste a receipt, review once, send the requests

Status: **accepted by George (Dec 11), revision 4**. Implementation proceeds milestone by milestone in
separate PRs. Nothing here is deployed or configured until its own PR is merged by George.
Date: Dec 11, 2026. Author: mealsplit Eng. Decision owner: George.

> **About the name.** `ROADMAP.md` has a "Phase 2: multi-user foundation". This plan is a **personal**
> Phase 2 for one user. If approved, the roadmap's multi-user phase becomes Phase 3 and freemium
> Phase 4. Nothing below blocks multi-user later.

## 0. Decisions (Dec 11)

| # | Topic | Decision |
|---|---|---|
| 1 | Homeserver | George's **Lenovo X1 Carbon** (early-2020s i7, 16 GB, Intel iGPU, no discrete GPU). **CPU inference, text formatting only.** Upgrade only after validation (§3.6) |
| 2 | Server stack | **Go + SQLite** on the X1 |
| 3 | Network and auth | Local on the X1 over **Tailscale**. Tailscale on the iPhone is fine. Auth = tailnet membership, plus at most a trivial device token. No hosted-API fallback |
| 4 | Source of truth | **The X1.** History, contacts, and receipt images/audit records live on the server. The phone keeps only the in-progress bill and a read cache. Existing local data is imported once (§4) |
| 5 | No-AI fallback | Fine to have none in the app. If the server or AI is down, George pastes the receipt to his assistant. Manual typed format still works (it's just the parser) |
| 6 | Latency | **~30 s per receipt: decided.** The benchmark still runs to pick the model |
| 7 | Intake | **In-app only**: paste text or upload an image (on-device OCR), then the guided flow. No Shortcut, no share sheet |
| 8 | Friends | A text with a Venmo or Apple Cash request, nothing more. Friend links and accounts are out of scope |
| 9 | Repo housekeeping | Done: stale branches deleted, head-branch auto-delete on. Dependabot approved (M0): PRs target `preview`, never auto-merged |

**OPEN QUESTION: the X1's exact CPU model.** Memory bandwidth decides real speed (§3.4). Run
`lscpu | grep 'Model name'` and `uname -a` and send the output. Also confirm the OS (see §3.2 for the
OS recommendation, Ubuntu Server LTS).

## 1. Goal and principles

**End goal:** paste or upload a receipt, check one proposed draft, say who was there, assign items,
and send one text per friend. Receipt to requests sent in about a minute, with the original kept for audit.

- **The pure parser stays the source of truth for a bill.** The model only *proposes* structure.
  Code converts it to `[quantity] name signed-unit-price` text, the user reviews the diff, and `parseReceipt` decides.
- **Models transcribe, code does arithmetic.** The model never computes unit prices or totals.
- **Every proposal reconciles** against the printed subtotal and total, or shows where it's off.
- **The X1 holds the data; the app never computes money movement.** iOS can't send requests silently.
- **Nothing reaches production without George's merge**, including server-side changes.

## 2. Where we are today (verified on `preview` @ `aca9ce0`)

| Area | State |
|---|---|
| App | Vite 8, React 19, strict TS, Biome, Vitest, Playwright on iPhone WebKit and Pixel Chromium |
| Core | `src/core/{parser,split,money,links}.ts` are pure. The parser is explicit text, one row per line, every line an item |
| State | `useReducer` store. `Bill.parsedTotalC` and `selectors.reconcile` exist, but the text parser never fills a printed total |
| Storage | `Storage` over localStorage: versioned envelope v3, migrations, backup key, JSON export/import |
| OCR | tesseract.js 7.0.0 from our origin, lazy-loaded. Produces editable text with spacing junk (`$ 35 . 49`) |
| Hosting | Static files on the VPS. `preview` → preview, `main` → production, via environment-scoped SSH keys. CSP `connect-src 'self'` |
| Hygiene | 0 open PRs besides this plan. Stale branches gone. `preview` is 1 merge commit behind `main` (same tree). No Dependabot config, PR template, or changelog |

Pain points from the real burrito receipt: (1) `x 2 $15.00` is a **line total**, but the parser wants a unit
price; (2) **add-on lines** like `Chicken $6.00` belong to the burrito above; (3) **summary lines**
(`Subtotal`, `Total`) must be deleted by hand; (4) **OCR junk** (`$ 35 . 49`, tabs, `8.625%` columns);
(5) **no check** against the printed total.

## 3. Receipt formatting

### 3.1 Pipeline

```text
input (pasted text | image -> on-device OCR text)
  -> X1 server: POST /format     (text model, JSON-schema constrained output)
  -> ReceiptJSON                 (strict schema, validated)
  -> toReceiptText()             (pure core: arithmetic, cents, odd remainders)
  -> reconcile()                 (pure core: items vs printed subtotal, all rows vs printed total)
  -> review diff                 (UI: original | proposed text, mismatches highlighted)
  -> parseReceipt()              (unchanged source of truth)
     fallback: type the text format by hand, or paste the receipt to the assistant
```

**Why JSON first:** schema-constrained output makes every response valid, the arithmetic leaves
the model (small models transcribe well and divide badly), and one tested converter serves the model,
the benchmark, and any later formatter.

`ReceiptJSON` (sketch). The model emits a **compact variant** (short keys, no pretty printing) so it
produces fewer output tokens, because on CPU every output token costs ~0.1 s:

```ts
interface ReceiptJSON {
  items: { name: string; quantity: number;      // integer >= 1
           lineTotal: string;                   // "15.00", as printed for the whole line
           addons: { name: string; lineTotal: string }[] }[];
  charges: { kind: 'tax' | 'tip' | 'fee' | 'discount'; name: string; amount: string }[]; // signed
  printed: { subtotal?: string; total?: string };
  notes?: string[];                             // anything the model could not place
}
```

Amounts are decimal strings, so float rounding never creates cents. `toReceiptText()` folds add-ons
into the parent (`2x Chipotle Burrito + Chicken + Avocado 12.50`). When a line total doesn't divide
evenly, it emits two rows (`1x … 8.34` and `1x … 8.33`) so the cents add up. It drops subtotal and
total rows and keeps them only as `printed`, which fills the existing `parsedTotalC`.

**Review step:** a diff of the original and the proposed text, with a reconciliation badge
("Items $34.50 = printed subtotal ✓, total $35.49 ✓") and any `notes`. Accepting the proposal fills
the existing source box, still editable. Nothing parses without a tap. The review step also lets George
attach an unattached add-on by hand if the model got it wrong.

### 3.2 Options considered, and the OS question

| | In-browser model | **X1 text model (chosen)** | X1 vision model |
|---|---|---|---|
| Pasted text | Weak at ≤1.7B | **Good** (3B–4B) | Not needed |
| Screenshots or photos | No | OCR first, then the text model | Not practical on the X1 (§3.5) |
| iPhone latency | ~15 s to first token, ~1 GB download | **~20–40 s estimated** (§3.4), ~30 s accepted | Minutes on CPU |
| Cost | $0 | $0 (hardware owned) | Needs new hardware |
| Ops burden | Medium (model hosting, tab crashes) | Low-medium (one box) | Medium |

In-browser is out for now: a Safari tab gets ~1.9 GB shared by JS, WASM, and GPU, iOS kills it without
warning, and long GPU submits lose the device ([nearform.com, Oct 2026](https://nearform.com/digital-community/web-ai-runtimes-five-ways-to-run-a-language-model-in-the-browser/),
[WebKit bug 311598](https://bugs.webkit.org/show_bug.cgi?id=311598)).

A rules-only formatter was considered and **dropped** (decision 5).
**OS for the X1.** It matters a little, and **Ubuntu Server LTS is recommended**:
- Ollama publishes official Linux builds, and they are what most tests and docs assume.
- **Correction to an earlier assumption:** FreeBSD *does* have Ollama, as the community port
  `misc/ollama` (0.40.x on latest, amd64 only; [portstatus](https://portstatus.bsdproject.de/misc/ollama/)).
  `misc/llama-cpp` (with `llama-server` and an rc service) is also current
  ([portstatus](https://portstatus.bsdproject.de/misc/llama-cpp/)). Both are maintained, but they track
  upstream through the ports tree, and on CPU the Ollama Vulkan/GPU options don't apply anyway.
- Go, SQLite, and Tailscale work on both. The systemd/Linux service and nginx conventions on the VPS
  (Debian family) carry over directly to Ubuntu, so there's one set of commands to remember.
- If the X1 already runs FreeBSD and works, keep it: our Go server talks to either runtime over HTTP.
  Either way it isn't a blocker.

### 3.3 Runtime

**Ollama** on Ubuntu (schema-constrained output via `format`, model management, `keep_alive`,
prefix caching). `llama-server` with a GBNF grammar is the leaner alternative, or the choice on FreeBSD
if the Ollama port gives trouble. The model port is never exposed; our Go server sits in front.

### 3.4 CPU speed and latency on the X1

**Candidates** (all instruct, non-thinking, Q4_K_M, JSON-schema constrained):

| Model | Size | Why |
|---|---|---|
| `qwen3:4b-instruct` (2507) | ~2.5 GB | Best structured-output quality at this size, Apache 2.0. Use the **instruct** build: thinking variants burn the output budget |
| `llama3.2:3b` | ~2 GB | Speed baseline, a bit faster than the 4B models |
| `qwen2.5:3b-instruct` | ~1.9 GB | Strong at JSON for its size (research-only licence; fine for personal use) |
| `gemma3:4b` / `phi-4-mini` (3.8B) | ~2.5–3 GB | Alternatives if the above miss on real receipts |

**Published CPU numbers** (decode = generation tok/s, PP = prompt processing tok/s):

| Source and hardware | Model (Q4) | PP tok/s | Decode tok/s |
|---|---|---|---|
| [r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/comments/1oh6k6u/some_usage_notes_on_lowend_cpu_llms_and_home/): Ryzen 4650U, llama.cpp | Qwen3-4B-Instruct-2507 | 29 | 11 |
| [localllmrig](https://localllmrig.com/free-llm-showdown/speeds.csv): 8-vCPU Xeon VM | Qwen3-4B-Instruct-2507 / Llama-3.2-3B | 166 / 200 | 14.2 / 17.7 |
| [Big Iron](https://www.bigiron.cc/guides/predicting-local-llm-speed-from-memory-bandwidth-tested-on-three-cpus): i5-10400H, i7-10700 | Qwen3-4B | n/a | 9.3 / 6.7 |
| [IT Space](https://blog.jiatool.com/en/posts/ollama_llm_cpu/): i7-12700, Ollama | Qwen2.5 3B / Llama 3.2 3B | n/a | ~10 / ~14 |
| [irubik](https://www.irubik.cn/en/benchmark-cpu-only.html): i5-12400, Ollama | Qwen2.5 3B | n/a | ~17 |
| [TechyHub](https://techyhub.co/hardware/core-i7-1165g7): bandwidth *estimates* | Qwen3-4B-Instruct Q6 | n/a | ~10 (i7-1165G7), ~12 (i7-1260P) |

Decode is limited by memory bandwidth (`tokens/s ≈ bandwidth ÷ model size`). A 4B Q4 model is ~2.5 GB,
so realistic decode on an 11th/12th-gen X1 is ~8–12 tok/s. Thin laptops also throttle under sustained load.

**My estimate for an i7-1165G7 / 1260P class X1** (to be replaced by the benchmark, §3.5).
Workload: ~450 prompt tokens (≈250 a cached prefix) and ≈150–300 compact JSON tokens out.

| Model | Decode | PP | Prompt | Output | **End to end** |
|---|---|---|---|---|---|
| `qwen3:4b-instruct` | 8–12 tok/s | 30–80 tok/s | 3–7 s warm, 6–15 s cold | 13–38 s | **~20–45 s, typically ~30 s** |
| `llama3.2:3b` | 11–15 tok/s | 50–120 tok/s | 2–5 s warm, 4–9 s cold | 10–27 s | **~15–30 s, typically ~22 s** |

Model load from cold adds ~1–5 s (use a long `keep_alive`). Constrained decoding adds a few percent.
A 10th-gen i7-10510U would be roughly 30–50% slower. Levers if it's slow: stream rows as they arrive,
keep the system prompt and schema byte-identical for the prefix cache, and keep the schema compact.
**~30 s is decided**, so the X1 should be fine if the benchmark confirms these numbers. The benchmark stays: it picks the model.

### 3.5 Benchmark: the data decides the model and any upgrade

`scripts/bench-formatter.mjs` (dependency-free Node 20), run by George on the X1 or against it over Tailscale:

```text
node scripts/bench-formatter.mjs --host http://<x1-tailnet-name>:11434 \
     --models qwen3:4b-instruct,llama3.2:3b,qwen2.5:3b-instruct,gemma3:4b,phi4-mini \
     --runs 3 --out bench-results/
```

- **Inputs:** `bench/receipts/*.txt` (receipt text or OCR output) and `*.expected.txt` (the text George
  would paste). The **repo is public**, so only synthetic or redacted receipts are committed. Real ones live in a
  gitignored `bench/private/`.
- **Reports per model and receipt:** schema-valid rate, reconcile-pass rate against the printed total,
  item-row exact-match rate, amount-level accuracy, cold and warm total seconds, decode and prompt tok/s,
  and peak RAM. Output is a markdown table plus JSON.
- **Decision rule (proposed):** pick the best model that reaches ≥95% reconcile-pass on ≥20 real receipts
  with a warm p50 ≤ 30 s. If none do, try prompt and schema tweaks, then consider hardware (§3.6).

The scoring core is pure and unit-tested.

### 3.6 Images

Screenshots and photos go through the **existing on-device tesseract OCR**, then to the text model.
A good receipt VLM (`qwen3-vl:8b-instruct`, ~6 GB) would need an 8B decode at ~3–5 tok/s plus
hundreds of image tokens prefilled at CPU speed, which is **minutes per receipt**. Small VLMs fit but
misread numbers: in a 2026 test, `qwen3-vl:2b` and `4b` and `gemma3:4b` failed receipt reads
([webscraft.org](https://webscraft.org/en/blog/lokalniy-ocr-v-ollama-7-visionmodeley-na-8-i-16-gb-scho-realno-chitaye-dokumenti)).
The text model repairs much OCR junk, the diff shows the original, and the image is kept for audit.

### 3.7 When the server or AI is unavailable

- The app checks `GET /health` with a ~2 s timeout when the receipt step opens.
- **Unreachable** (off Tailscale, X1 asleep, server down): "AI unavailable" with a one-line reason.
  George can still **type the receipt in the text format by hand** (today's parser) or paste it to his
  assistant for formatting. Image upload still runs OCR, and its text can be edited by hand.
- No rules-only auto-formatter, no retry queue. A failed AI call leaves the text box as it was.
- History, contacts, and saved meals are on the server, so they're **read-only or unavailable** off the
  tailnet (cached copies stay readable). The in-progress bill is kept on the phone.

### 3.8 Hardware: why a Mac mini, and when to upgrade

I suggested a Mac mini earlier as the cheapest large speed jump with the least upkeep. It isn't needed to start.

| Option | Memory bandwidth | 4B text receipt | Vision (8B VLM) | Idle power (~$/yr at $0.15/kWh) | Noise | Approx. price (verify) |
|---|---|---|---|---|---|---|
| **X1 Carbon (have it)** | ~60–75 GB/s theoretical | ~20–40 s | No (minutes) | ~5–10 W (~$7–13) | Quiet idle, fan on load | $0 |
| **Mac mini M4, 16 / 24 GB** | 120 GB/s unified; GPU prefill ~350–420 tok/s | ~5–10 s | ~10–25 s | ~5 W (~$7) | Silent | ~$600 / ~$800 |
| Used mini PC, Ryzen 7 (780M) or Ryzen AI (890M) | ~80–90 GB/s DDR5-5600 | ~12–25 s | Slow, 1–3 min | ~8–15 W (~$10–20) | Quiet to moderate | ~$300–600 used |
| Used desktop, RTX 3060 12 GB | 360 GB/s on GPU | ~2–5 s | ~5–15 s | ~40–70 W (~$50–90) | Audible, large | ~$400–600 used |
| Same with RTX 4060 Ti 16 GB | 288 GB/s | ~2–5 s | ~5–15 s | ~40–70 W (~$50–90) | Audible, large | ~$500–800 used |
| Intel N100-class mini PC | ~25–38 GB/s | ~40–90 s | No | ~6–10 W | Silent | ~$150–200 |

Sources: the CPU benchmarks above and [llamaperf](https://llamaperf.com/gpu/m4-16gb),
[Macyou](https://macyou.co/benchmarks), [vettedconsumer](https://vettedconsumer.com/mac-mini-m4-32gb-first-party-benchmark-qwen3-llama-cpp/)
(Qwen3 4B on an M4: ~33–36 tok/s decode). Prices are approximate. The N100 is **slower than the X1**.

**Recommendation (a few receipts a week, ~30 s acceptable, always on):** stay on the X1 and benchmark
first. If an upgrade is ever worth it, buy a **Mac mini M4 (16 GB for text, 24 GB to read images directly)**:
~4x faster text and practical image-direct reading at ~5 W idle, silent, with no driver or Linux upkeep.
A used GPU desktop is faster per dollar but costs ~$50–90 a year idle and adds noise and size. A Ryzen mini
PC is only ~1.5–2x the X1.

**X1 as a server (caveats):** keep it on AC with a charge limit of 60–80% (TLP
`charge_control_end_threshold` on Linux); lid-closed action "do nothing" (`HandleLidSwitch=ignore`) and no
overheating in a bag; disable sleep on AC; start Tailscale, Ollama, and the Go server at boot (systemd, or rc
on FreeBSD); expect some thermal throttling; and keep the Tailscale device key from expiring.

## 4. Persistence: the server is the source of truth

### 4.1 Split of responsibility

| Data | Where it lives | On the phone |
|---|---|---|
| History (saved meals) | **X1**, SQLite | Read cache only |
| Contacts (people, handles, groups) and the request log | **X1**, SQLite | Read cache only |
| Receipt images and audit records | **X1**, files plus SQLite metadata | Not kept, except the current bill's image until saved |
| In-progress bill (current draft, assignments) | **Phone**, localStorage (as today) | Source of truth until "Save to history" |
| My payment details | Phone, or X1 (decide in M4; default phone, it's tiny and needed offline) | |

Consequences: no phone-side `BlobStore`, no IndexedDB, no sync/merge engine. One user, so
**last-write-wins** by `updatedAt` is enough if the same record is edited from two devices.

### 4.2 Storage abstraction changes

- Keep the `Storage` interface for the in-progress bill and cached settings.
- Add a **`ServerClient`** (typed `fetch` to the X1 API) and a **read cache** in localStorage
  (`{fetchedAt, data}`) for history and contacts. Cached data is shown when the X1 is unreachable, marked as cached.
- Envelope v4 keeps the in-progress bill and cache. Old history and people move to the server via the import (§4.4).
- Export stays as a JSON download, now served from the server (`GET /export`), with a zip bundle that includes images.

### 4.3 Server: Go + SQLite (confirmed)

- **Go**, stdlib `net/http`, one binary, SQLite (pure-Go driver, WAL), images as files on disk.
- **Endpoints:**
  - `GET /health`
  - `POST /format` (text → `ReceiptJSON`)
  - `GET/PUT/DELETE /contacts`, `/meals` (list, get, upsert, delete), `PUT /meals/:id/requests` (the request log)
  - `PUT/GET /images/:id`, `PUT/GET /audit/:id`
  - `POST /import` (one-time, §4.4), `GET /export`
- **Reach and auth:** `tailscale serve` gives `https://<name>.<tailnet>.ts.net` with a real certificate
  (the PWA is HTTPS). Nothing is public (no Funnel). Auth is tailnet membership, plus an optional
  shared-secret header that's off unless George wants it. CORS allows only our two origins, and the nginx CSP
  adds that one host to `connect-src`. *That config change is reviewed and deployed only through George's merge.*
- **Backups:** the X1 now holds the only copy, so backups matter. Nightly SQLite snapshot (`.backup` or
  Litestream) plus images, copied to the VPS or a drive. A restore drill goes in the runbook.
- **Ops:** a systemd unit (rc on FreeBSD), `/health` check, and a short `docs/SERVER.md` runbook
  (install, model pins, Tailscale, power settings, backup and restore).
- **Deploys:** manual (`make deploy-server`) until George approves automation. CI builds and tests it, never deploys.

### 4.4 One-time import

- On first connection to the X1, the app offers **"Move my saved data to the server"** if localStorage holds
  history or people.
- The phone sends its current envelope to `POST /import`. The server inserts by stable id, skipping ids it
  already has, so running it twice is harmless.
- Only after the server confirms does the phone drop history and people from localStorage, keeping a
  JSON export download as a safety copy. `me` and the in-progress bill stay on the phone.
- Old stored bills have no images, so audit records start empty for them.

### 4.5 Contacts and the request log

**Contacts are added by hand.** vCard import is dropped: the `.vcf` format is a standard, but a file
carries far more than we need (addresses, birthdays, notes, photos), it arrives from the Files app as
untrusted input to parse, and importing it would copy personal data of third parties onto the server for
no benefit. A person is just:

| Field | Notes |
|---|---|
| Display name | Required |
| Venmo username | Optional. Already cleaned by `cleanVenmo` |
| Phone or email | Optional. Used for Apple Cash (`sms:`) and Zelle text |
| Crypto wallet address | Optional, **marked "later"**: stored if entered, no feature uses it yet |

Handles are **public identifiers, not credentials**. Nothing here can move money, and the app never asks
for a password, token, seed phrase, or private key. A wallet address is public by design, and the UI
says so next to the field.

**Quick-select chips** on the who-was-there step list saved people sorted by **recency and
frequency** (most recent request first, then number of meals together), computed from the request log.

**Request log.** The server stores one row per person per meal in `requests`:

| Field | Meaning |
|---|---|
| `mealId`, `personId` | The meal and the saved person (a name snapshot is kept in the meal) |
| `shareC` | Their share in cents, as computed when the request was made |
| `method` | `venmo`, `apple-cash`, `zelle`, or `copy` |
| `requestedAt` | Set when George **taps Request**. The app cannot confirm the message or Venmo request was actually sent, so the label reads "Requested", never "Sent" |
| `paidAt` | Optional. A **manual tick** by George, never inferred |

This gives history ("who have I requested, when, for how much"), the recency and frequency ranking, and a
"still unpaid" view. Re-requesting adds a new row, and history keeps all of them.

## 5. Intake and the guided flow (in-app only)

### 5.1 Getting a receipt in

Input stays as today: **paste text** or **upload an image** (on-device OCR). Additions: a big **Paste**
button (also reads a screenshot where Safari allows), and the image is saved with the meal as audit data.

### 5.2 The guided flow

A single guided column replaces the step bar for new bills. The step bar stays for editing.

1. **Receipt:** paste or upload, tap **Format with AI** (when reachable), review the diff and reconciliation
   badge, then **Use this**. Or type the text format by hand.
2. **Who was there:** chips from recent people and groups (from the server).
3. **Assign:** tap as today (multi-select, everyone, undo).
4. **Review:** per-person totals that reconcile with the receipt.
5. **Send:** §5.3. **Save** stores the meal, image, and audit record on the X1.

*Optional later:* typed or dictated assignment ("Alex had the chicken burrito"), only if tapping proves slow.

### 5.3 Reimbursement messages

- **Exists:** Venmo charge links (with a `venmo://` fallback), Apple Cash via a prefilled `sms:`, and copyable Zelle text.
- **"Send all" queue:** open person 1's request, and on return the app marks them *sent* and offers
  **Next: Sam ($14.20)**.
- **Group text option:** one prefilled iMessage listing each person's line.
- **Tracking:** the request log (§4.5): *Requested* is stamped when George taps Request, *Paid* is a manual tick, and a "remind" button reopens the same message and logs another row.
- **Not possible on iOS:** sending without your tap, or reading whether someone paid.
- **Out of scope:** read-only "what I owe" links, friend accounts, and sharing.

## 6. Process: durable and automatic, never auto-production

| Item | Proposal | Status |
|---|---|---|
| Stale branches, head-branch auto-delete | | **Done** |
| Dependabot | `.github/dependabot.yml`: weekly **grouped** npm and GitHub Actions updates, target `preview`, no auto-merge, pins kept | **Approved, M0** |
| Merge-back `main` → `preview` | A workflow on push to `main` reports when `preview` lacks `main`'s commit. I open the PR (a bot-opened PR wouldn't run required checks without a token, which is a new secret) | Proposed, M0 |
| Templates and changelog | PR template, release checklist template, `CHANGELOG.md`, a `vX.Y.Z` tag on each promotion after your merge | Proposed, M0 |
| Uptime check | Scheduled workflow `curl`s both URLs and compares `release.json`. Alerts only, never deploys | Proposed, M0 |
| Server ops | `docs/SERVER.md` runbook (§4.3) | M2 |

**The rule stays:** feature branch, PR to `preview` (deploys preview when you merge), then a release PR
`preview` → `main`. Your merge is the production approval. No workflow merges, promotes, or deploys production on its own.

## 7. Architecture

```mermaid
flowchart LR
  subgraph iPhone
    PWA[mealsplit PWA<br/>React + pure core<br/>tesseract OCR, manual format]
    LS[(localStorage<br/>in-progress bill, read cache)]
    PWA <--> LS
    PWA -->|venmo:// sms: copy| PAY[Venmo / Messages / Zelle]
  end
  subgraph VPS[Vultr VPS: public]
    NG[nginx: static PWA<br/>prod + preview]
  end
  subgraph Home[X1 laptop, Ubuntu Server: tailnet only]
    API[mealsplit-server, Go<br/>/format /contacts /meals /images /import]
    DB[(SQLite WAL)]
    FS[(receipt images)]
    OL[Ollama, CPU<br/>qwen3:4b-instruct or llama3.2:3b]
    API --> DB & FS
    API -->|localhost| OL
  end
  GH[GitHub Actions<br/>checks + preview/prod deploy] -->|SSH, env-scoped keys| NG
  PWA -->|HTTPS load| NG
  PWA <-->|Tailscale HTTPS, only on tailnet| API
  DB -.->|nightly backup| BK[(VPS or drive)]
```

## 8. Milestones (each item is one small PR, reviewed on preview)

**M0: process**
1. Dependabot config (grouped weekly, target `preview`, no auto-merge).
2. PR and release templates, `CHANGELOG.md`, and read-only drift and uptime workflows.

**M1: pure core for the AI path (no server)**
1. `ReceiptJSON` type and validator, and `toReceiptText()` with tests (odd cents, add-ons, quantities).
2. `reconcile()` against printed subtotal and total, filling `parsedTotalC`.
3. Benchmark fixtures and the scoring core for §3.5.

**M2: X1 benchmark and server foundation**
1. `scripts/bench-formatter.mjs`. George runs it with real receipts; **the results pick the model**.
2. `server/` skeleton: Go, SQLite, `/health`, CI job, `docs/SERVER.md` (OS setup, Tailscale, Ollama). No deploy.

**M3: AI formatting end to end**
1. `/format` with a JSON schema through Ollama, tested against the benchmark set.
2. App: server URL setting, reachability check, **Format with AI**, and the review diff UI with the badge.

**M4: server-side data**
1. Contacts, meals, images, and audit endpoints in SQLite, with nightly backups.
2. App: `ServerClient`, read cache, history and people read from the server, saved meals with images.
3. One-time import of localStorage history and people, with a JSON safety export.

**M5: people and sending**
1. Add-person form (name, Venmo, phone/email, optional wallet), recent/frequent chips, and saved groups.
2. "Send all" queue, the request log (requested, manual paid tick), and the group text option.

**M6: guided single-screen flow**
1. Receipt → People → Assign → Send in one column, reusing the existing reducer actions.
2. Playwright coverage on both devices, including the AI-unavailable state.

**Later (optional):** talk-to-assign, server-side OCR, or hardware upgrade, only if real use shows a need.

Until M3 lands, nothing about receipts changes in the app. M0 and M1 need no server.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Model misreads an amount | Schema output, code-side arithmetic, reconciliation against printed totals, mandatory diff review, and the benchmark gate |
| X1 too slow or too hot | Benchmark measures real latency first. Levers in §3.4. Upgrade path in §3.8 |
| X1 is a laptop (battery, lid, sleep) | The §3.8 settings. Off the tailnet, the app still does manual formatting |
| **X1 holds the only copy of history** | Nightly backups to the VPS or a drive, a restore drill, and a JSON export |
| X1 down means no history or contacts | Read cache on the phone, and the in-progress bill stays local |
| OCR errors feed the model | Review diff, original image kept, OCR text in the benchmark set |
| Real receipts leak through the public repo | Only synthetic or redacted fixtures committed. Real ones stay in gitignored `bench/private/` |
| Import loses data | Idempotent by id, confirmation from the server before local removal, and a safety export |
| Ollama tag drift | Pin model digests, and rerun the benchmark on upgrade |
| Storage v4 migration breaks old data | Additive migration, v1–v4 fixtures, and the existing backup key |
| Scope creep (accounts, friend links, bots, Shortcuts) | Explicitly out of scope (§0) |

## 10. Questions for George

1. **OPEN:** the X1's exact CPU model (§0), and confirmation of the OS (Ubuntu Server LTS recommended, §3.2).
2. Should **My payment details** live on the server too, or stay on the phone? [Default: phone.]
3. Where should nightly backups go: the VPS, or a local drive on or near the X1? [Default: the VPS.]
