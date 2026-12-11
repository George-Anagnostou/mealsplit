# Phase 2 plan: paste a receipt, review once, send the requests

Status: **proposal, revision 2 (George's answers folded in)**. This is a plan only. Nothing here is
built, deployed, or configured yet, and PR #13 is on hold until George says otherwise.
Date: Dec 11, 2026. Author: mealsplit Eng. Decision owner: George.

> **About the name.** `ROADMAP.md` already has a "Phase 2: multi-user foundation". This plan is a
> **personal** Phase 2 for one user. If approved, the roadmap's multi-user phase becomes Phase 3 and
> freemium Phase 4. Nothing below blocks multi-user later, and nothing builds it early.

## 0. Decisions so far (Dec 11) and open questions

| # | Topic | Decision |
|---|---|---|
| 1 | Homeserver | George's existing **Lenovo X1 Carbon** (early-2020s i7, 16 GB, Intel iGPU, no discrete GPU). **CPU inference, text formatting only.** Buy better hardware only after the idea is validated by a benchmark (§3.5, §3.6) |
| 2 | Network and auth | Everything stays local on the homeserver, reached over **Tailscale**. Not sensitive data. Auth = tailnet membership, plus at most a trivial device token. No hosted-API fallback (one-line future option, §3.7) |
| 3 | Tailscale on iPhone | Fine. Off-tailnet behavior is defined in §3.4 |
| 4 | Intake | **In-app only**: paste text or upload an image (on-device OCR), then the guided flow. No iOS Shortcut, no share-sheet work |
| 5 | Friends | They get a text with a Venmo or Apple Cash request. Nothing more. Friend links and accounts are **out of scope** |
| 6 | Repo housekeeping | Done: the 4 merged branches are deleted and head-branch auto-delete is on (`preview`/`main` are protected). Dependabot is approved: PRs target `preview`, never auto-merged. It is milestone M0 |

**OPEN QUESTIONS** (these change the plan; defaults in brackets are what I'll assume until told otherwise):

1. **Source of truth for history, contacts, and receipt images.** Is it the **phone** (local-first,
   with optional sync to the homeserver) or the **homeserver** (server-primary, the phone caches)?
   [Default: phone-first. The app keeps working with no server, and the homeserver is an optional
   sync and backup target. See §4.1 for the tradeoff.]
2. **The X1's exact CPU model and OS.** Memory bandwidth and core count decide the real speed
   (§3.3). Please run `lscpu | grep 'Model name'` (Linux), or look in Settings > About (Windows), and
   tell me the OS and version. Which X1 Carbon generation and RAM type (LPDDR4X or LPDDR5) is the quickest
   proxy. [Default: assume an 11th- or 12th-gen i7, Linux or Windows with Ollama.]

## 1. Goal and principles

**End goal:** paste or upload a receipt, check one proposed draft, say who was there, assign
items, and send one text per friend. Receipt to requests sent in about a minute, with the original
kept for audit.

- **The pure parser stays the source of truth.** A model may only *propose text* in the existing
  `[quantity] name signed-unit-price` format. The user reviews it, and `parseReceipt` decides.
- **Models transcribe, code does arithmetic.** The model never computes unit prices or totals. A
  pure, tested converter does.
- **Every proposal reconciles** against the printed subtotal and total, or shows exactly where it is off.
- **Works without the server.** The rules-only formatter and today's manual format always work. AI is an
  optional extra, never required.
- **No silent money movement.** iOS can't send requests silently, and we won't try.
- **Nothing reaches production without George's merge**, including any server-side change.

## 2. Where we are today (verified on `preview` @ `aca9ce0`)

| Area | State |
|---|---|
| App | Vite 8, React 19, strict TS, Biome, Vitest (coverage gates), Playwright on iPhone WebKit and Pixel Chromium |
| Core | `src/core/{parser,split,money,links}.ts` are pure. The parser is explicit text, one row per line, every line an item |
| State | `useReducer` store. `Bill.parsedTotalC` and `selectors.reconcile` exist, but the text parser never fills a printed total (it is always `null`) |
| Storage | One `Storage` interface over localStorage: versioned envelope v3, migrations, backup key, JSON export/import |
| OCR | tesseract.js 7.0.0 served from our origin, lazy-loaded. Produces editable text with spacing junk (`$ 35 . 49`) |
| Hosting | Static files on the VPS. `preview` deploys preview, `main` deploys production, via environment-scoped SSH keys. CSP `connect-src 'self'` |
| Repo hygiene | 0 open PRs besides this plan. The 4 stale branches are gone, head-branch auto-delete is on. `preview` is still 1 merge commit behind `main` (same tree). No Dependabot config, PR template, or changelog yet |

Pain points from the real burrito receipt:

1. **Line totals vs unit prices.** `x 2 $15.00` is a line total, but the parser wants a unit price.
2. **Add-on lines.** `Chicken $6.00` under a burrito belongs to that burrito.
3. **Summary lines.** `Subtotal` and `Total` must be deleted by hand, or they count twice.
4. **OCR junk.** `$ 35 . 49`, tabs, `8.625%` columns.
5. **No proof it's right.** Nothing checks the result against the printed total.

## 3. Receipt formatting

### 3.1 One pipeline, interchangeable formatters

```text
input (pasted text | image -> on-device OCR text)
  -> Formatter            (rules normalizer | homeserver text model)
  -> ReceiptJSON          (strict schema, validated)
  -> toReceiptText()      (pure core: arithmetic, cents, odd remainders)
  -> reconcile()          (pure core: items vs printed subtotal, all rows vs printed total)
  -> review diff          (UI: original | proposed text, mismatches highlighted)
  -> parseReceipt()       (unchanged source of truth)
```

**Why JSON first instead of the model writing the text format directly:** schema-constrained
output makes every response valid, the arithmetic leaves the model (small models transcribe well and
divide badly), and one tested converter serves every formatter.

`ReceiptJSON` (sketch, finalized in its own PR). The server uses a **compact variant** of this
shape (short keys, no pretty printing) so the model emits fewer output tokens, because on CPU
every output token costs ~0.1 s:

```ts
interface ReceiptJSON {
  items: { name: string; quantity: number;      // integer >= 1
           lineTotal: string;                   // "15.00", as printed for the whole line
           addons: { name: string; lineTotal: string }[] }[];
  charges: { kind: 'tax' | 'tip' | 'fee' | 'discount'; name: string; amount: string }[]; // signed
  printed: { subtotal?: string; total?: string };
  notes?: string[];                             // anything the formatter could not place
}
```

Amounts are decimal strings, so float rounding never creates cents. `toReceiptText()` folds
add-ons into the parent (`2x Chipotle Burrito + Chicken + Avocado 12.50`). When a line total doesn't
divide evenly, it emits two rows (`1x … 8.34` and `1x … 8.33`) so the cents add up. It drops subtotal
and total rows and keeps them only as `printed`, which fills the existing `parsedTotalC`.

**Review step:** a diff of the original and the proposed text, with a reconciliation badge
("Items $34.50 = printed subtotal ✓, total $35.49 ✓") and any `notes`. Accepting the proposal fills
the existing source box, still editable. Nothing parses without a tap.

### 3.2 Options considered

| | (d) Rules normalizer | (a) In-browser model | (b) Homeserver text model (X1 now) | (c) Homeserver vision model |
|---|---|---|---|---|
| Pasted text | Good on common layouts | Weak at ≤1.7B | **Good** (3B–4B) | Not needed |
| Screenshots or photos | Uses OCR text | No | OCR first, then (b) | Not practical on the X1 (§3.5) |
| iPhone latency | Instant | ~15 s to first token, ~1 GB download | ~20–35 s estimated (§3.3) | Minutes on CPU |
| Away from the tailnet | Yes | Yes | No (AI shows unavailable) | No |
| Cost | $0 | $0 | $0 (hardware owned) | Needs new hardware |
| Ops burden | None | Medium | Low-medium (Ollama on one box) | Medium |

**(a) In-browser, checked late 2026:** Safari on iOS has WebGPU and WebLLM runs on iPhone, but a
tab gets only ~1.9 GB shared across JS, WASM, and GPU, iOS kills it without warning, and long GPU
submits lose the device (WebKit bug 311598). That limits it to ≤1.7B text models (LFM3-1.7B ran at
~14 tok/s on an iPhone 16, with the first word after ~15 s). **Not now.** Sources: [nearform.com web AI
runtimes (Oct 2026)](https://nearform.com/digital-community/web-ai-runtimes-five-ways-to-run-a-language-model-in-the-browser/),
[kealjones.com LFM3 on iPhone](https://kealjones.com/lm-experiments/demos/lfm3-webllm/),
[WebKit bug 311598](https://bugs.webkit.org/show_bug.cgi?id=311598).

**(d) Rules normalizer (pure, `src/core/normalize.ts`)** is Stage A and always available:
- repair spacing (`$ 35 . 49` → `35.49`) and drop tab and percent columns (`Sales Tax 8.625% $2.54` → `Sales Tax 2.54`);
- classify summary lines (subtotal, total, balance, change, card, auth) as `printed`, not items;
- tag tax, tip, fee, and discount words;
- treat `name x N $line` as a line total;
- fold add-ons into the previous item when the line is indented, starts with `+`, `Add`, `Extra`,
  `No`, or `Sub`, or costs $0.

Where it can't be sure (unindented add-ons such as `Chicken $6.00`), it offers a one-tap "attach to
item above" in the review step instead of guessing. It emits the same `ReceiptJSON`, so it shares
the converter, reconciliation, and diff UI.

### 3.3 Stage B on the X1: CPU inference for text

**Runtime:** Ollama (simplest: schema-constrained output through the `format` field, model
management, `keep_alive`, prefix caching). `llama-server` with a GBNF grammar is the leaner swap if
Ollama overhead matters. Ollama's port is never exposed; our small server sits in front (§4.3).

**Model candidates** (all instruct, non-thinking, Q4_K_M, strict JSON via schema):

| Model | Size | Why |
|---|---|---|
| `qwen3:4b-instruct` (2507) | ~2.5 GB | Best structured-output quality at this size, Apache 2.0. Use the **instruct** build: thinking variants burn the output budget (one user saw ~3,000 thinking tokens for a 100-token answer) |
| `llama3.2:3b` | ~2 GB | Speed baseline, a bit faster than the 4B models |
| `qwen2.5:3b-instruct` | ~1.9 GB | Strong at JSON for its size (note: research-only licence, fine for personal use) |
| `gemma3:4b` / `phi-4-mini` (3.8B) | ~2.5–3 GB | Alternatives if the above miss on real receipts |
| `qwen2.5:1.5b-instruct` | ~1 GB | Fast lane, ~2x quicker. Probably too error-prone, included as a floor |

**Measured and published CPU numbers** (generation = decode tok/s, PP = prompt processing tok/s):

| Source and hardware | Model (Q4) | PP tok/s | Generation tok/s |
|---|---|---|---|
| [r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/comments/1oh6k6u/some_usage_notes_on_lowend_cpu_llms_and_home/): ThinkPad, Ryzen 4650U, DDR4-3200, llama.cpp | Qwen3-4B-Instruct-2507 | 29 | 11 |
| [localllmrig speeds.csv](https://localllmrig.com/free-llm-showdown/speeds.csv): 8-vCPU Xeon VM | Qwen3-4B-Instruct-2507 | 166 | 14.2 |
| same | Llama-3.2-3B-Instruct | 200 | 17.7 |
| [Big Iron](https://www.bigiron.cc/guides/predicting-local-llm-speed-from-memory-bandwidth-tested-on-three-cpus): i5-10400H (4 threads), i7-10700 (4 threads) | Qwen3-4B | n/a | 9.3 / 6.7 |
| [IT Space](https://blog.jiatool.com/en/posts/ollama_llm_cpu/): i7-12700 desktop, Ollama | Qwen2.5 3B / Llama 3.2 3B | n/a | ~10 / ~14 |
| [irubik](https://www.irubik.cn/en/benchmark-cpu-only.html): i5-12400, Ollama | Qwen2.5 3B | n/a | ~17 |
| [LocalLLM.in](https://localllm.in/blog/ollama-vram-requirements-for-local-llms): i7-12700H, Ollama, CPU only | a larger model | 20.8 | 5.6 |
| [TechyHub](https://techyhub.co/hardware/core-i7-1165g7) (bandwidth *estimates*, not measurements) | Qwen3-4B-Instruct Q6 | n/a | ~10 on i7-1165G7 (68 GB/s), ~12 on i7-1260P (77 GB/s) |

Decode speed is limited by memory bandwidth (`tokens/s ≈ bandwidth ÷ model size`, and
real laptops reach roughly 70–100% of that, per Big Iron). A 4B Q4 model is ~2.5 GB, and an
11th/12th-gen X1 has ~60–75 GB/s of theoretical bandwidth, so the ceiling is ~25 tok/s and realistic
decode is ~8–12 tok/s. Thin laptops also throttle on sustained load (my estimate: a further 10–30%
loss for a 30-second run).

**My estimate for an i7-1165G7 / 1260P class X1** (to be replaced by the benchmark, §3.6):

| Model | Decode | Prompt processing | Prompt (≈450 tok, 250 of them a cached prefix) | Output (≈150–300 compact JSON tokens) | **End to end** |
|---|---|---|---|---|---|
| `qwen3:4b-instruct` | 8–12 tok/s | 30–80 tok/s | 3–7 s warm, 6–15 s cold | 13–38 s | **~20–45 s, typically ~30 s** |
| `llama3.2:3b` | 11–15 tok/s | 50–120 tok/s | 2–5 s warm, 4–9 s cold | 10–27 s | **~15–30 s, typically ~22 s** |

Also: model load from cold is ~1–5 s (set `keep_alive` to a few hours), and constrained decoding adds a
few percent. If the CPU is a 10th-gen i7-10510U (older X1 Carbon Gen 8), expect roughly 30–50% slower.

**What makes it feel faster than the number:**
- The rules draft appears instantly and is usable while the model works.
- Stream the response, and show rows as they arrive.
- A byte-identical system prompt and schema come first, so Ollama reuses its prefix cache.
- The short, compact JSON schema above.
- Verdict: **a ~20–40 s wait is acceptable for a few receipts a week**, but it is the number most
  likely to push George toward new hardware.

### 3.4 Off-tailnet and failure behavior

- The app checks `GET /health` on the homeserver with a ~2 s timeout when the receipt step opens.
- **Reachable:** an "Improve with AI" button appears beside the rules draft.
- **Unreachable** (off Tailscale, laptop asleep, server down): the button shows "AI unavailable" with a
  one-line reason. The rules-only draft, the diff review, and the manual text box all still work. Image
  upload still works, because OCR is on-device.
- No retry queue and no silent failures. A failed AI call leaves the rules draft untouched.
- The model can only propose text. Reviewing the diff is how you approve it, so an error never
  reaches the splitter without a tap.

### 3.5 Images: vision is not practical on the X1

Screenshots and photos keep going through the **existing on-device tesseract OCR**, then the text
formatter. Reasons: a good receipt VLM (`qwen3-vl:8b-instruct`, ~6 GB) would need an 8B decode at
~3–5 tok/s on this CPU plus hundreds of image tokens to prefill at ~30–80 tok/s. That is **minutes
per receipt**. Small VLMs fit but misread numbers: in a 2026 test, `qwen3-vl:2b` and `4b` failed
receipt reads, and `gemma3:4b` failed too ([webscraft.org](https://webscraft.org/en/blog/lokalniy-ocr-v-ollama-7-visionmodeley-na-8-i-16-gb-scho-realno-chitaye-dokumenti)).

Mitigations: the text model repairs a lot of OCR junk, the review diff shows the original, the image
is kept for audit, and the eval set includes OCR output as inputs. A later option is server-side OCR
(e.g. `glm-ocr`, ~2.7 GB), but only if tesseract proves the weak link in the benchmark.

### 3.6 Benchmark milestone: the data decides the model and any upgrade

A small, dependency-free script `scripts/bench-formatter.mjs` (Node 20), run by George on the X1 or
against it over Tailscale:

```text
node scripts/bench-formatter.mjs --host http://<x1-tailnet-name>:11434 \
     --models qwen3:4b-instruct,llama3.2:3b,qwen2.5:3b-instruct,gemma3:4b,phi4-mini \
     --runs 3 --out bench-results/
```

- **Inputs:** `bench/receipts/*.txt` (receipt text or OCR output) with `*.expected.txt` (the hand-formatted
  text George would paste). The **repo is public**, so only synthetic or redacted receipts get committed. George's
  real ones live in a gitignored `bench/private/` folder.
- **Per model and receipt it reports:** schema-valid rate; reconcile-pass rate against the printed
  total; item-row exact-match rate; amount-level accuracy; seconds to first token and total (cold and
  warm, from Ollama's own counters); decode and prompt tok/s; and peak RAM.
- **Output:** a markdown table plus JSON, comparing each model with the rules-only baseline.
- **Decision rule (proposed):** pick the best model that reaches ≥95% reconcile-pass on ≥20 real receipts
  with a warm p50 ≤ 30 s. If none do, upgrade hardware (§3.8). If the rules normalizer alone already
  reaches ≥90%, the model becomes an optional extra and the upgrade can wait.

The harness core (scoring) is pure and unit-tested, and runs against the rules normalizer in M1.

### 3.7 Hosted API (future option only)

One line: a hosted model behind the same `/format` endpoint could be added later if ever needed. It
needs a secret on the server, so it would need George's explicit go-ahead. It is **not** part of this plan.

### 3.8 Hardware: why a Mac mini, and when to upgrade

I suggested a Mac mini earlier because it is the cheapest way to get a large jump in speed with the
least upkeep. It is not needed to start. Compared with the X1:

| Option | Memory bandwidth | 4B text receipt | Vision (8B VLM) | Idle power (~$/yr at $0.15/kWh) | Noise | Approx. price (verify) |
|---|---|---|---|---|---|---|
| **X1 Carbon (have it)** | ~60–75 GB/s theoretical | ~20–40 s | No (minutes) | ~5–10 W (~$7–13) | Quiet idle, fan on load | $0 |
| **Mac mini M4, 16 / 24 GB** | 120 GB/s unified, GPU prefill ~350–420 tok/s | ~5–10 s | ~10–25 s | ~5 W (~$7) | Silent | ~$600 / ~$800 |
| Used mini PC, Ryzen 7 (780M) or 8-series / Ryzen AI (890M) | ~80–90 GB/s with DDR5-5600 (Vulkan iGPU helps prefill) | ~12–25 s | Slow, 1–3 min | ~8–15 W (~$10–20) | Quiet to moderate | ~$300–600 used |
| Used desktop, RTX 3060 12 GB | 360 GB/s on GPU | ~2–5 s | ~5–15 s | ~40–70 W for the whole box (~$50–90) | Audible, large | ~$400–600 used |
| Same with RTX 4060 Ti 16 GB | 288 GB/s | ~2–5 s | ~5–15 s, room for bigger models | ~40–70 W (~$50–90) | Audible, large | ~$500–800 used |
| Intel N100-class mini PC | ~25–38 GB/s, 4 small cores | ~40–90 s | No | ~6–10 W | Silent | ~$150–200 |

Notes on the table: speeds and prices are approximate and sourced from the benchmarks above and
[llamaperf](https://llamaperf.com/gpu/m4-16gb), [Macyou](https://macyou.co/benchmarks), and
[vettedconsumer](https://vettedconsumer.com/mac-mini-m4-32gb-first-party-benchmark-qwen3-llama-cpp/)
(Qwen3 4B on an M4: ~33–36 tok/s decode, ~350–420 tok/s prefill). Prices move, so check before buying.
The N100 is **slower than the X1** (single memory channel), so it is not an upgrade.

**Recommendation for "a few receipts a week, latency-tolerant, always on":**
1. **Stay on the X1 and run the benchmark first.** Upgrading gains nothing until the data says latency or accuracy is the problem.
2. **If it is, buy a Mac mini M4 (16 GB for text only, 24 GB if you want images read directly).**
   Reason in one line: it's the only option that gives ~4x faster text and makes image-direct reading practical at
   ~5 W idle, silent, with no drivers or Linux upkeep.
3. A used GPU desktop is faster per dollar, but ~$50–90 a year in idle power plus noise and size is a poor
   fit for a few receipts a week. A used Ryzen mini PC is cheap, but only ~1.5–2x the X1, not enough to matter.

**Running the X1 as a server (caveats):**
- **Battery:** keep it on AC, and set a charge limit of 60–80% (Lenovo Vantage or BIOS "Battery Charge Threshold"
  on Windows; `charge_control_end_threshold` through TLP on Linux). A swollen battery is the real risk.
- **Lid closed:** set the lid action to "do nothing" (Windows power plan, or `HandleLidSwitch=ignore` in
  `logind.conf` on Linux) and make sure it can't overheat in a bag or on a bed.
- **Sleep and updates:** disable sleep and hibernate on AC, enable "power on after loss" if the BIOS has it, and
  schedule reboots for OS updates. Start Tailscale and Ollama at boot (systemd unit or a service).
- **Thermals and RAM:** a thin chassis throttles under sustained load, and the 16 GB is soldered. A 4B model plus the
  OS fits fine, but bigger models won't.
- **Network:** give it a stable Tailscale name and keep key expiry disabled for that device.

## 4. Persistence: contacts, history, receipt images

### 4.1 Local-first or server-primary (OPEN QUESTION 1)

| | **Phone-first** (IndexedDB, optional sync to homeserver) | **Server-primary** (homeserver is truth, phone caches) |
|---|---|---|
| Works off the tailnet | Fully | Read-only cache, writes queue |
| Works if the X1 dies | Yes, nothing lost | Needs the X1's backups |
| Data loss risk | iOS eviction or a cleared Safari (mitigated by `persist()` and export, plus the sync copy) | Laptop disk (mitigated by nightly backups) |
| Multiple devices | After sync | Natural |
| Code | Today's model plus an additive sync adapter | A conflict-free write path, an offline queue, and a server schema first |
| Fits "I don't want to build auth" | Yes | Yes (tailnet), but more server code |

**Default: phone-first.** It builds on what exists, keeps the app fully useful when the X1 is off,
and the homeserver adds backup and a second device later. Server-primary only makes sense if George
wants the laptop and phone to share one live history.

### 4.2 How the storage abstraction extends (phone-first)

- Keep `Storage` (small, synchronous state) as is. Add a sibling **`BlobStore`** interface
  (`put/get/delete/list`) with an IndexedDB implementation and an in-memory fake for tests.
- Add an **`AuditRecord`** per bill: image id(s), raw input text, OCR text, formatter id and model
  version, `ReceiptJSON`, the accepted text, the reconciliation result, and timestamps. History entries
  reference it by id.
- Envelope v4 adds `receiptIds` to bills and meals. The migration from v3 is additive.
- Export becomes a bundle: JSON plus images as a `.zip` via a tiny pure zip writer. JSON-only import keeps working.
- Images are downscaled to ~1600 px (~200–400 KB). 100 receipts take ~40 MB.
- Ask iOS to keep storage (`navigator.storage.persist()`), and nudge a backup after N days.
- A later `SyncAdapter` wraps both stores. Every record carries a stable id and `updatedAt`, merged
  last-writer-wins (one user, few devices).

### 4.3 The small server (only `/format` at first)

- **Go**, stdlib `net/http`, one binary, like `bookmarks`. A Node server would also work.
- **Endpoints:** `GET /health`, `POST /format` (text → `ReceiptJSON` through Ollama). `/sync` and
  `/blobs` are added only if sync is approved (M7).
- **Reach and auth:** `tailscale serve` provides `https://<name>.<tailnet>.ts.net` with a real
  certificate (required, since the PWA is HTTPS and mixed content is blocked). Nothing is public (no Funnel).
  Auth is tailnet membership. An optional shared-secret header is the most I'd add, and it is off unless
  George wants it. CORS allows only our two origins, and the nginx CSP adds that one host to
  `connect-src` (this config change is reviewed and deployed only through George's merge).
- **Ops:** a systemd unit, a `/health` check from a cron or free uptime monitor, and a short runbook in
  `docs/SERVER.md` (install, models, pins, Tailscale, power settings, restore drill if sync exists).
- **Backups (only if the server stores data):** nightly copy of SQLite and images to the VPS or a drive. A `/format`-only
  server stores nothing and needs none.
- **Deploys:** manual (`make deploy-server`) until George approves automation. CI builds and tests it but never deploys it.

### 4.4 Contacts

- **iOS Contacts Picker API:** still not supported in Safari on iOS (caniuse and firt.dev, Dec 2026),
  so it is a feature-detected bonus at most.
- **vCard import (recommended):** in Contacts, select people, Share, Save to Files, then pick the `.vcf`
  in mealsplit. A pure `parseVCard()` reads names and phones. George adds the Venmo handle once.
- **From history:** "People you've split with" chips on the who-was-there step, sorted by recency and frequency.
- **Groups:** save "Brunch crew" as a set of friends and apply it in one tap.

## 5. Intake and the guided flow (in-app only)

### 5.1 Getting a receipt in

Input stays what it is today: **paste text** or **upload an image** (on-device OCR). Additions:

- A big **Paste** button. Where Safari allows it, `navigator.clipboard.read()` also takes a screenshot.
- The image (if any) is kept as audit data. There is no Shortcut, share target, or messaging bot.
  (iOS Safari doesn't support Web Share Target anyway.)

### 5.2 The guided flow

A single guided column replaces the step bar for new bills. The step bar stays for editing.

1. **Receipt:** paste or upload. The rules draft shows instantly. **Improve with AI** (when reachable)
   replaces it with the model's draft. A diff and a reconciliation badge sit in the middle, then **Use this**.
2. **Who was there:** chips from recent people and groups.
3. **Assign:** tap, as today (multi-select, everyone, undo).
4. **Review:** per-person totals that reconcile with the receipt.
5. **Send:** §5.3.

*Optional later idea (not in scope):* typed or dictated assignment ("Alex had the chicken burrito")
resolved by a deterministic name and item matcher, with a confirm diff. It only gets built if tapping
proves too slow in real use.

### 5.3 Reimbursement messages

- **Exists:** Venmo charge links (with a `venmo://` fallback), Apple Cash via a prefilled `sms:`, and copyable Zelle text.
- **"Send all" queue:** open person 1's request, and on return the app marks them *sent* and offers
  **Next: Sam ($14.20)**. One tap per person.
- **Group text option:** one prefilled iMessage with each person's line and your handles.
- **Tracking:** sent and paid checkmarks per person in history, and a "remind" button that reopens the same message.
- **Not possible on iOS:** sending without your tap, reading whether someone paid, or background sending from a PWA.
- **Friends get a text with a Venmo or Apple Cash request, nothing more.** Read-only "what I owe" links,
  friend accounts, and sharing are **out of scope**.

## 6. Process: durable and automatic, never auto-production

| Item | Proposal | Status |
|---|---|---|
| Stale branches | The 4 merged branches | **Done** (deleted) |
| Auto-delete head branches | `delete_branch_on_merge` | **Done** (on; `main` and `preview` are protected) |
| Dependabot | `.github/dependabot.yml`: weekly **grouped** npm and GitHub Actions updates, target `preview`, no auto-merge. Exact version pins stay | **Approved, milestone M0.** Merging its PRs deploys preview, which is your call each time |
| Merge-back `main` → `preview` | A workflow on push to `main` reports when `preview` lacks `main`'s commit (job summary or issue). I open the PR. A bot-opened PR wouldn't run required checks without a token, and a token is a new secret | Proposed, M0 (read-only, no secret) |
| Release checklist | `.github/PULL_REQUEST_TEMPLATE/release.md`: what changed, tested on iPhone, storage migration risk, rollback note, merge-back done | Proposed, M0 |
| PR template | Summary, why, how tested, what to try on iPhone, core purity checklist | Proposed, M0 |
| Changelog and versions | `CHANGELOG.md` (Keep a Changelog), a `vX.Y.Z` tag on each promotion after your merge, and the version shown in Data | Proposed, M0 |
| Uptime check | A scheduled workflow `curl`s both URLs and compares the `release.json` commit. It alerts loudly and never deploys. GitHub pauses schedules after 60 days of repo inactivity | Proposed, M0 |
| Server ops | `docs/SERVER.md` runbook (§4.3) | M5 |

**The rule stays:** feature branch, PR to `preview` (deploys preview when you merge), then a release PR
`preview` → `main`. Your merge is the production approval. No workflow merges, promotes, or deploys production on its own.

## 7. Architecture (target, end of Stage B)

```mermaid
flowchart LR
  subgraph iPhone
    PWA[mealsplit PWA<br/>React + pure core<br/>rules normalizer + tesseract OCR]
    IDB[(IndexedDB<br/>state, images, audit)]
    PWA <--> IDB
    PWA -->|venmo:// sms: copy| PAY[Venmo / Messages / Zelle]
  end
  subgraph VPS[Vultr VPS: public]
    NG[nginx: static PWA<br/>prod + preview]
  end
  subgraph Home[X1 laptop: tailnet only]
    API[mealsplit-server Go<br/>/health /format]
    OL[Ollama, CPU<br/>qwen3:4b-instruct or llama3.2:3b]
    API -->|localhost| OL
  end
  GH[GitHub Actions<br/>checks + preview/prod deploy] -->|SSH, env-scoped keys| NG
  PWA -->|HTTPS load| NG
  PWA -.->|Tailscale HTTPS, only when on tailnet| API
  IDB -.->|optional later sync| API
```

Dotted lines are optional: with no server, everything but "Improve with AI" still works.

## 8. Milestones (each item is one small PR, reviewed on preview)

**M0: process (no app change, no server)**
1. PR template, release template, and `CHANGELOG.md`.
2. Dependabot config (grouped weekly, target `preview`, no auto-merge).
3. Read-only drift report (`preview` behind `main`) and uptime check workflows.

**M1: Stage A formatting (pure core, no server)**
1. `ReceiptJSON` type, validator, `toReceiptText()` with tests (odd cents, add-ons, quantities).
2. `reconcile()` against printed subtotal and total, filling `parsedTotalC`.
3. `normalize()` rules plus the eval harness and fixtures (start with the burrito receipts).
4. Review diff UI: proposed vs current, badge, attach-to-above, Use this.

**M2: local persistence and audit (no server)**
1. `BlobStore` (IndexedDB) plus `navigator.storage.persist()`.
2. Attach the receipt image and `AuditRecord` to bills and history (envelope v4 migration).
3. Export and import bundle (zip) plus a backup-age nudge.

**M3: people and sending (no server)**
1. vCard import, recent-people chips, and saved groups.
2. "Send all" queue, sent and paid tracking, and the group text option.

**M4: benchmark on the X1 (needs only Ollama on the X1, no app server)**
1. `scripts/bench-formatter.mjs` and the `bench/` layout (public fixtures, gitignored `bench/private/`).
2. George runs it with real receipts. **Results decide the model, whether the X1 is enough, and whether to upgrade.**
   Go/no-go gate for M5.

**M5: homeserver formatter (only if M4 passes)**
1. `server/` skeleton: Go, `/health`, CI job, runbook. No deploy.
2. `/format` with a JSON schema through Ollama, tested against the M4 set.
3. App: reachability check, **Improve with AI**, and the §3.4 unavailable state. CSP and CORS update for the tailnet host.

**M6: guided single-screen flow**
1. Receipt → People → Assign → Send in one column, reusing the existing reducer actions.
2. Polish: the diff, badge, and "Improve with AI" in place, Playwright coverage on both devices.

**M7: sync (only if OPEN QUESTION 1 says yes)** `/sync` and `/blobs`, `SyncAdapter`, backups, and a restore drill.

**M8 (optional):** talk-to-assign, or server-side OCR, if real use shows they are needed.

M0–M3 need no server, no secrets, and no new hosting, and are useful on their own.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Model misreads an amount | Schema output, code-side arithmetic, reconciliation against printed totals, mandatory diff review, and the M4 gate before choosing a model |
| X1 too slow or too hot | The benchmark measures real latency first. Rules draft appears instantly. Upgrade path is in §3.8 |
| X1 is a laptop (battery, lid, sleep, updates) | The §3.8 power and lid settings and charge limit. The app works without it |
| OCR errors feed the model | Review diff, original image kept, OCR text in the eval set, optional server OCR later |
| Real receipts leak through the public repo | Only synthetic or redacted fixtures are committed. Real ones stay in gitignored `bench/private/` |
| iOS evicts IndexedDB or Safari data is cleared | Home Screen install, `persist()`, backup nudge, and optional sync |
| Ollama tag drift (e.g. thinking variants) | Pin model digests in the runbook, and rerun the benchmark on upgrade |
| Storage v4 migration breaks old data | Additive migration, v1–v4 fixtures, and the existing backup key. Rollback caveat in the release PR |
| Scope creep (accounts, friend links, bots, Shortcuts) | Explicitly out of scope (§0). Ids and `updatedAt` are the only forward-looking additions |

## 10. Questions for George

The two open questions are in §0 (**source of truth** and **the X1's CPU and OS**). Beyond those:

1. After the M4 benchmark, what latency feels fine for one receipt: 20 s, 40 s, or 60 s? That decides whether
   the X1 stays. [Default: ≤ 30 s warm.]
2. Is "keep the app working with no server and treat the server as an extra" the right priority? [Default: yes.]
