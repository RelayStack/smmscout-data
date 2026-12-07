# SMMScout Open Data — Free SMM Panel Dataset & API

![License](https://img.shields.io/badge/license-CC%20BY%204.0-blue)
![Panels](https://img.shields.io/badge/panels-194-orange)
![Refresh](https://img.shields.io/badge/refresh-weekly-green)
![API](https://img.shields.io/badge/API-free%20%2F%20no%20key-important)
![Updated](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FRelayStack%2Fsmmscout-data%2Fmain%2Fmeta.json)

The **SMMScout dataset** is a free, open collection of SMM panel data: 194 SMM
panels with Scout Scores, measured API latency, service counts, payment methods,
verification status and dated flags — served as JSON and CSV and refreshed
automatically every week. It answers the question most panel rankings avoid:
what are the measured numbers behind each panel, on what date were they taken,
and can the ranking be recomputed from the published formula.

Use it to research panels, build price monitors, power comparison tools or train
models. No API key. CORS open. CC BY 4.0.

## 📦 Files

| Asset | Description |
|---|---|
| `data/panels.json` | Full dataset (primary source) |
| `data/panels.csv` | Same data, flat CSV |
| `data/stats.json` | Derived stats (score distribution, latency, platform counts) |
| `data/snapshots/` | Dated snapshot of every pull |
| `data/probes/` | Dated snapshot of the probe results for the fastest-measured rows (at most 60). `source` says whether they were measured live (`PROBE_TOKEN` configured) or read from the site's D1 probe cache (`source: cache`, with `probed_at` the cache's own date) |
| `SCHEMA.md` | Every field documented |
| `meta.json` | Refresh timestamp for badges |
| Live API | `https://smmscout.com/api/panels.json` |

## 🧑‍💻 How to use the SMM panel data

**Fetch with curl + jq** — the 10 panels with the most services:

```bash
curl -s https://smmscout.com/api/panels.json \
  | jq -r '.panels | sort_by(.services // 0) | reverse | .[:10][] | "\(.name)\t\(.services)"'
```

**Fetch in JavaScript (browser or Node):**

```js
const res = await fetch("https://smmscout.com/api/panels.json");
const data = await res.json();
const fastest = [...data.panels]
  .filter((p) => p.response_ms)
  .sort((a, b) => a.response_ms - b.response_ms)[0];
console.log(fastest.name, fastest.response_ms + "ms");
```

**Load into pandas (Python):**

```python
import pandas as pd
df = pd.read_csv("https://raw.githubusercontent.com/RelayStack/smmscout-data/main/data/panels.csv")
# full JSON payload (flags, liveness, per-panel inputs): https://smmscout.com/api/panels.json
print(df.sort_values("services", ascending=False).head(5))
```

## 🏆 The leaderboard (Scout Score / 125)

| # | Panel | Domain | Score | Services | API (ms) | Verified |
|---|---|---|---|---|---|---|
| 1 | Ezkify | ezkify.com | 105.1 | 8,700 | 517 | yes |
| 2 | Smmize | smmize.com | 97.6 | 643 | 296 | yes |
| 3 | BulkProvider | bulkprovider.com | 97.5 | 12,000 | 573 | no |
| 4 | JustAnotherPanel | justanotherpanel.com | 96.9 | 5,798 | 671 | no |
| 5 | SocialPanel24 | socialpanel24.com | 96.4 | 5,964 | 508 | no |

Full interactive table: **[SMM panel data explorer](https://relaystack.github.io/smmscout-data/)**
(GitHub Pages) or the [live directory](https://smmscout.com/panels/).

## 🏠 Panels we operate — disclosed, scored by the same rules

This dataset is published by the team behind two SMM panels. They are scored by
the identical formula and their numbers are **not adjustable**:

| Panel | Role | Score | Why the numbers are trustworthy |
|---|---|---|---|
| **Ezkify** (ezkify.com) | Retail panel | 105.1/125 · #1 | 8,700 services, 517ms API, verified; score drops would be published too |
| **Smmize** (smmize.com) | Wholesale provider | 97.6/125 · #2 | 643 services, 296ms API, 12 platforms, verified |

Both panels carry `"owned": true` in the data, and the site documents that no
mechanism exists to adjust their numbers — see the [disclosure](https://smmscout.com/disclosure/).
A recent catalog measurement dropped Smmize's score, and the drop was published
in the [changelog](https://smmscout.com/updates/). That is the point of the dataset.

## 🧮 How the Scout Score works

Score = longevity 30 (log-scaled, capped at 10 years) + catalog 25 (log-scaled,
capped at 9,000 services) + API performance 35 + platform breadth 10 (capped at
8 platforms) + owner verification 25. **Max 125.** Every score in this dataset is
recomputable from the published inputs. Full methodology:
https://smmscout.com/methodology/

A panel carries a score only when its data is complete **and** a measurement says
it is up: `data_quality` is not `"pending"` and `liveness.state` is `"ok"`, which
is exactly what the `operational` field reports. A dead or degraded domain is
listed with `"score": null` — a number is never carried by a panel that is not
answering.

Every panel also carries a **risk score** (`risk_score`, integer 0-100, higher =
more caution), built from five other public inputs: active flags, domain age, a
missing public price floor, pending data and owner verification. Bands: 0-19 low
risk · 20-39 caution · 40-59 elevated · 60+ high risk. The
`https://smmscout.com/api/v2/panels.json` endpoint publishes the matching
`risk_label`. The risk score is a warning band, not the ranking — the Scout Score
above is the ranking.

## ❓ FAQ

**Is the SMM panel data free?** Yes. JSON and CSV, no key, CORS open. The only
ask: attribute SMMScout with a link when you republish.

**How fresh is the data?** Refreshed automatically every Monday via GitHub
Actions; the `generated_at` field in `panels.json` records the pull time.

**Why are some panels missing scores?** Panels under review are listed with
`"data_quality": "pending"` and no score, and so is a panel whose liveness probe
did not find a healthy page (`"operational": false`, `liveness.state` not `"ok"`).
Scores are never invented for them.

**Can I use the data commercially?** Yes, under CC BY 4.0 with attribution.
The published formula may not be repackaged as a proprietary ranking.

**Where does the data come from?** Public measurements: WHOIS age, live catalog
counts and API probes from a single vantage point, dated on every panel page.

## 🔄 Refreshing

Weekly via `.github/workflows/refresh.yml` (Mondays 20:00 UTC — deliberately *after*
[`smmscout`'s weekly run](https://github.com/RelayStack/smmscout/blob/main/.github/workflows/weekly-maintenance.yml),
which is scheduled for 04:00 UTC and, like every scheduled run on this account, starts
hours late; the later slot means the mirror picks up the build the source just published
instead of the one it is about to supersede). Manual trigger:
**Actions → Refresh data → Run workflow**.

Every push and pull request is checked by `.github/workflows/verify.yml`, so a
dataset committed by hand cannot ship inconsistent with its derived files: the
published formula is recomputed for every row, `data/stats.json` must equal what
`scripts/stats.mjs` derives from the committed `data/panels.json`, and `meta.json`,
`data/panels.csv` and the published panel counts must all agree. The panel counts in
this README and in `docs/index.html` are derived, not hand-written: `refresh.yml` runs
`scripts/sync-claims.mjs` against `data/panels.json` before its consistency gate, and
`verify.yml` fails a branch whose counts do not match the dataset. The job needs
nothing but `node` — no `npm install`.

### Probe snapshots (`data/probes/`)

The pull also writes `data/probes/probes-<pull date>.json` via
`scripts/snapshot-probes.mjs`, which has two sources and records which one answered:

| | |
|---|---|
| `PROBE_TOKEN` repo secret set | live bulk `GET /api/probe?limit=60` with `x-probe-token` — rows measured during the run, `source: "live"` |
| unset | the token-free cached read `GET /api/probe?cached=1&limit=60` (D1 only, no outbound request), `source: "cache"`, and `probed_at` is the date of the cache's own measurement |

The bulk probe is behind `x-probe-token` (`functions/api/probe.ts` in
[`smmscout`](https://github.com/RelayStack/smmscout), commit `2ebbe53`) because it
re-measures up to the 60 targets × 6 outbound requests (the probe's own cap, not the
dataset size). The same secret must therefore be a
Pages variable in `smmscout` **and** a repo secret here; `smmscout`'s own
`weekly-maintenance.yml` skips its probe refresh with a `::warning::` when it is missing,
which is why an unset token leaves the cache frozen at its last measurement rather than
erroring.

Both paths fail the step when they cannot be read (a 401/403, any other non-200, an
unreachable host, or an empty result set) and a `source: "cache"` file more than 8 days
old raises `::warning title=Probe cache stale::`. `scripts/snapshot-probes.test.mjs`
pins that in `verify.yml`. A snapshot step that cannot fail is how `data/probes/` came to
be frozen for five weeks on green runs: from **2026-11-10 to 2026-12-07** the bulk
endpoint answered 401 with no token sent, nothing was written, and nothing went red. Those
five weeks have **no snapshot files and no backfill** — the measurements do not exist and
will not be invented; `data/probes/` resumes with the next pull.

## 📜 License

CC BY 4.0 — see `LICENSE`.

## 🔗 Links

- Live directory: https://smmscout.com/panels/
- Methodology: https://smmscout.com/methodology/
- Market report: https://smmscout.com/market-report/
- Data API docs: https://smmscout.com/api/
- Scam reports & risk flags: https://smmscout.com/scam-reports/
