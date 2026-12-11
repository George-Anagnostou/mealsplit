<!--
Use for the promotion PR from `preview` into `main`:
  gh pr create --base main --head preview --template release.md --title "Release vX.Y.Z"
Merging this PR deploys PRODUCTION. Use a merge commit, not squash or rebase.
-->

## Release vX.Y.Z

### What is in this release

<!-- Paste the new CHANGELOG.md section. -->

### Checklist before merging

- [ ] The preview site (https://preview.mealsplit.georgeanagnostou.com) shows this release's commit
- [ ] Tried the main flow on a real iPhone: receipt, people, assign, split, request
- [ ] Offline reload and the update prompt behave (if the service worker or build changed)
- [ ] CI is green on this PR: `check (20)`, `check (22)`, `deploy-files`, `e2e`
- [ ] **Storage migration risk:** none, or described below. Older app versions may refuse newer data
- [ ] **Rollback note:** how to undo this release (see `docs/RELEASES.md`), and whether data needs care
- [ ] `CHANGELOG.md` has this version and today's date

### Storage or data changes

<!-- "None", or what changes and how existing data is migrated. -->

### After merging

- [ ] The production deployment succeeded in Actions
- [ ] Tag the release: `git tag -a vX.Y.Z -m "vX.Y.Z" <merge commit> && git push origin vX.Y.Z`
- [ ] Merge `main` back into `preview` through a PR (the "preview is behind main" check reports this)
