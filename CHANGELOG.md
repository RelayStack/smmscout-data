# Changelog

Tracked on the site: https://smmscout.com/updates/

## 2026-12-07
- **Probe snapshots resume, and a failed one is now red.** `data/probes/` had been
  frozen since `probes-2026-11-03.json`: from the 2026-11-10 scheduled run onward the
  bulk `GET /api/probe?limit=60` answered `401 bulk probe requires x-probe-token`
  (the guard shipped in `smmscout` commit `2ebbe53` on 2026-11-03), and the step read
  `curl -sf ... || true` plus an `except` that only printed — so it wrote nothing and
  the run stayed green for seven pulls.
  `scripts/snapshot-probes.mjs` replaces that block: it sends `x-probe-token` when a
  `PROBE_TOKEN` repo secret exists, otherwise uses the token-free cached read
  (`?cached=1`, D1-only, same 60 targets) and records which source answered in the
  file; a 401/403, any other non-200, an unreachable endpoint, or an empty result set
  now fails the step, and a cache more than 8 days old raises
  `::warning title=Probe cache stale::`. `scripts/snapshot-probes.test.mjs` pins all
  of that in `verify.yml` (18 assertions, no network, no `npm`).
  The 2026-11-10 → 2026-12-07 gap has **no files and no backfill**: those measurements
  were never taken.
- **The published panel count is derived from the dataset, not hand-written.** The
  2026-12-01 scheduled `refresh` (run 46613378791) pulled 194 panels correctly and then
  died on its own consistency gate — 9 "… claims 193 but the dataset has 194 panels"
  lines across `README.md` and `docs/index.html` — so the mirror kept publishing
  the 2026-11-30 build for six days: 193 rows, no `7xsmm-com`, and — comparing that
  frozen build with the 2026-12-07T08:43:03.477Z pull on the day of the fix — 81 of its
  193 published scores differing from live. Nothing
  self-heals that: the count was human copy, and the gate that catches it runs *inside*
  the job it fails.
  `scripts/sync-claims.mjs` now rewrites the count phrases (`N SMM panels`, the
  `panels-N-` badge segment, `"panels": N`) from `data/panels.json`; `refresh.yml` runs
  it before its consistency gate, and `verify.yml` runs it with `--check` so a branch
  that hand-edits a count fails on the PR instead of on the bot refresh. The gate itself
  is unchanged — it is the independent check on the rewrite, and subset phrases ("the 10
  panels with the most services") are still excluded exactly as it excludes them.
- Ghost of the same bug: the 2026-10-19 growth spurt (129 -> 193) shipped with stale
  claims because `verify.yml` never runs on a `GITHUB_TOKEN` push. The 2026-10-26 entry
  below fixed the *detection*; this fixes the *cause*, so the third growth spurt cannot
  repeat either incident.

## 2026-10-26
- **Catch-up refresh after the source's false-liveness recovery.** The mirror had been
  stuck on the 2026-10-19 pull: the source's 2026-10-22 weekly run published 77
  `liveness.state: degraded` / `http-5xx` verdicts from one sweep, and 76 of those 77
  domains answered HTTP 200 when re-measured on 2026-10-26 (only smmstore-com is a
  genuine 503). Wiring that payload through this repo would have frozen a snapshot
  claiming 65 healthy panels were down, so the refresh was held until the source
  recovered (its `RelayStack/smmscout` fix shipped 2026-10-26, `data_built_at`
  2026-10-26T10:06:05.001Z, `ok` 178 / `degraded` 2 / `dead` 13, 121 published scores).
  Catch-up was `workflow_dispatch` of `refresh.yml` (run 40306578257, commit `c104a00`),
  not a hand-written payload: the live `/api/panels.json` was pulled twice a few minutes
  apart (10:16:49Z and 10:19:21Z) and the `panels` arrays were required to be deep-equal
  before the writes.
  `data/panels.json` now carries the same 193 rows and the same `panels` array hash as
  the served payload; `data/snapshots/panels-2026-10-26.json` and
  `data/probes/probes-2026-10-26.json` are from this pull.
- **Published panel-count claims corrected (129 -> 193).** The dataset grew from 129 to
  193 panels on 2026-10-19, but the README badge and prose, the explorer's title /
  description / og / JSON-LD / body copy, and the GitHub repo description all still said
  129 — and nothing failed, because a commit pushed by `refresh.yml` uses the job's
  `GITHUB_TOKEN`, which does not trigger `verify.yml`. The superseded numbers are the
  one write path the gate never covered; `refresh.yml` now runs
  `scripts/verify-consistency.mjs --report` itself before it commits.
- **Leaderboard refreshed to the current dataset** — the top five moved with the
  2026-10-26 data: Ezkify 103.2, Smmize 96.7, InstantPanel 96.1, BulkProvider 95.1,
  SMMResellerPanel 95.0 (PRM4U and BulkFollows are no longer in the top five). Mean
  Scout Score 84.5, median 86.5, max 103.2 over 121 scored rows.
- The `0 20 * * 1` slot is unchanged and did not fire late on 2026-10-26: it is scheduled
  for 20:00 UTC, so the 10:20Z catch-up was the manual run, not a missed schedule. (The
  "Mondays 03:00 UTC" line still quoted in older notes was superseded on 2026-10-13.)

## 2026-10-13
- **The mirror now refreshes *after* the source it mirrors.** `refresh.yml` ran at
  `0 3 * * 1` while `RelayStack/smmscout`'s `weekly-maintenance.yml` — the run that
  republishes `https://smmscout.com/api/panels.json` — is `0 4 * * 1` and publishes
  ~15 min into its run. Scheduled runs on this account start hours late (the source
  started 2026-10-12T11:29Z and 2026-10-05T11:01Z), so the 03:00 slot always pulled
  the build the source was about to supersede: on 2026-10-13 this dataset carried
  `data_built_at` 2026-10-12T01:51:34Z against a live 2026-10-12T11:36:05Z, and 59 of
  129 published `score` values differed (114 `response_ms` too; `liveness.state` agreed).
  The slot is now `0 20 * * 1`, ~8 h past the latest observed source start. This
  supersedes the "Mondays 03:00 UTC" line in the 2026-08-16 entry below; the pull URL
  and the dataset shape are unchanged — it is still the live Function-derived
  `/api/panels.json` with `operational`, never the static artifact.
- **Every run now reports the build it mirrored**, and flags a pull that is not newer
  than the committed copy (`::warning title=Stale mirror pull::`). That silent case —
  no diff, "no changes", green — is what let the ordering bug go unnoticed for weeks.
- **Catch-up run after the fix** (run 38369958560, commit `9d5944b`): the published
  dataset again matches `https://smmscout.com/api/panels.json` — same
  `data_built_at` 2026-10-12T11:36:05.417Z and 0 of 129 published scores differing
  (59 before). `scripts/validate.mjs`, `scripts/stats.mjs` +
  `git diff --exit-code -- data/stats.json` and `scripts/verify-consistency.mjs`
  all pass on the committed dataset.

## 2026-09-13
- **Data refresh to the current payload** — 129 panels, `generated_at`
  2026-09-13T15:32:18Z. The mirror's `data/panels.json` had been a 2026-09-08
  snapshot and `data/panels.csv` / `data/stats.json` / `meta.json` were still the
  106-panel 2026-09-07 pull.
- **`risk_score` semantics changed — every one of the 129 rows moved.** The
  mirror carried a pre-unification copy computed by the retired static formula, on
  a different scale (e.g. nsboostbd-com 8 -> 50, smmstore-com 23 -> 45,
  addfans-org 28 -> 75, followdeh-com 13 -> 50). All 129 values are now the single
  published 0-100 warning band documented at
  https://smmscout.com/methodology/ ("The risk score"), the same number the site,
  the page HTML, `/api/v1/panels.json`, `/api/v2/panels.json` and the static
  `/api/panels.json` serve. `risk_label` (Low risk / Caution / Elevated / High
  risk) is published by `/api/v2/panels.json`; it is not in this dataset's
  `panels.json`, which carries the numeric `risk_score` only. Do not compare a
  value copied from a payload older than 2026-09-13 against the current ones.
- **New fields from the live API:** `liveness`
  (`{ state, reason, detail, http_status, checked_at }`) and `operational`.
  A panel that is not operational now carries `score: null` — 16 dead/degraded
  rows lost their ranking number while keeping their flags and risk score.
- **`data/panels.csv` rebuilt** (129 rows, up from 106) and `data/stats.json`
  regenerated: mean Scout Score 89.3, median 90.8, max 105.1 over the 60 scored
  panels; 69 panels are unscored today (67 with pending data, 16 not operational).
- **`scripts/validate.mjs` and `scripts/stats.mjs` now implement the published
  rules** — the catalog input is clamped at the published 9,000-service cap and
  "scored" means complete data *and* an operational liveness measurement. Without
  those, `validate.mjs` rejected the current payload on 7 rows and the weekly
  refresh would have failed again; `stats.mjs` was counting two dead domains as
  score 0, which pulled the published mean down to 86.4.
- **Docs corrected:** README and the GitHub Pages explorer no longer advertise
  106 panels, the explorer reads the published `score` field instead of carrying
  its own copy of the formula, the CSV links point at `data/panels.csv`, and
  SCHEMA.md now documents the fields this dataset actually has (snake_case, plus
  `liveness`, `operational` and `risk_score`).
- **CI now checks every committed dataset, not just the weekly pull.**
  `.github/workflows/verify.yml` runs on every push and pull request: the
  published formula is recomputed per row (`scripts/validate.mjs`),
  `scripts/stats.mjs` must leave `data/stats.json` byte-identical
  (`git diff --exit-code`), and the new `scripts/verify-consistency.mjs` requires
  `meta.json` == `{updated: generated_at, panels: count}`, the CSV to carry the
  generator-of-record header, the same row count and the same slugs, every
  published panel-count claim in README/docs to equal the dataset, and the
  JSON-LD blocks in `docs/index.html` to parse. This is the gate that was missing
  when the 2026-09-08 hand-commit above shipped a 129-row `data/panels.json` next
  to derived files still describing 106. Node only: no `package.json`, no
  `npm install`.

## 2026-08-16
- v1.0: initial release (106 panels)
- Scoring v3: platform breadth input, log-scaled age/catalog, weights 30/25/35/10/25
- Weekly refresh automation (GitHub Actions, Mondays 03:00 UTC)
- Dataset fields synced with the live API (snake_case, full measured inputs)
