# Changelog

All notable changes to MealSplit. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the version numbers follow [Semantic Versioning](https://semver.org/) in a personal-app sense.

## How versions and tags work

- **Unreleased** collects changes merged into `preview` since the last release. Add a line in the same PR
  as the change, under *Added*, *Changed*, *Fixed*, or *Removed*.
- A **release** is a promotion of `preview` into `main` through the release PR template. In that PR, move
  the Unreleased lines under a new `## [X.Y.Z] - YYYY-MM-DD` heading.
- **Versions:** `MAJOR.MINOR.PATCH`. MINOR for new user-visible features, PATCH for fixes and internal
  changes, MAJOR when saved data changes in a way older versions can't read (a storage envelope bump).
- **Tags:** after the release PR is merged and production has deployed, tag the merge commit on `main`
  as `vX.Y.Z` (annotated). The `version` in `package.json` is bumped in the release PR.
- Tags are never moved or deleted. A bad release is fixed forward, or rolled back with
  `docs/RELEASES.md` and recorded here.

## [Unreleased]

### Added
- Process: Dependabot (weekly, grouped, targeting `preview`), PR and release templates, this changelog,
  and read-only scheduled checks for "preview is behind main" and site uptime.
