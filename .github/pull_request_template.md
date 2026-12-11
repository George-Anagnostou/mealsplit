## What changed and why

<!-- One or two sentences. Link the plan or issue if there is one. -->

## How it was tested

- [ ] `npm run check` (typecheck, lint, tests with coverage)
- [ ] `npm run test:e2e` when the UI changed
- [ ] Tried on a phone, when it affects how the app looks or behaves

## What to try

<!-- Concrete steps for the reviewer, e.g. "open Receipt, paste the example, check the total". -->

## Checklist

- [ ] Core logic (`src/core`) stays pure: no DOM, no storage, no network
- [ ] New or changed core behavior has tests
- [ ] No secrets, tokens, or personal receipts committed
- [ ] Docs updated if behavior or workflow changed
- [ ] Does **not** merge to `main` (promotion goes through the release PR template)

<!-- Merging into `preview` deploys the preview site. Merging into `main` deploys production. -->
