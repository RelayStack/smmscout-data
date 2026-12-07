#!/usr/bin/env node
/**
 * Snapshot the site's probe results into `data/probes/probes-<pull date>.json`.
 *
 * The bulk probe (`GET /api/probe?limit=60`) re-measures up to 60 panels x 6
 * outbound requests, so `RelayStack/smmscout` gates it behind `x-probe-token`
 * (`functions/api/probe.ts`, commit 2ebbe53). The token-free alternative the
 * same handler offers is the *cached* read (`?cached=1`): D1 only, no outbound
 * request, same 60 targets (sorted by published `responseMs`, same order the
 * bulk path uses), same fields minus `endpoint`/`mismatch`.
 *
 * This script therefore has two sources and states which one answered:
 *
 *   PROBE_TOKEN set    -> live bulk probe, `source: "live"`, fresh measurements
 *   PROBE_TOKEN unset  -> `?cached=1`, `source: "cache"`, repeated until the
 *                         cache itself advances
 *
 * The old step this replaces did `curl -sf ... || true` and caught every
 * exception into a bare `print()`, so from 2026-11-10 it wrote no file and the
 * run stayed green: `data/probes/` froze for five weeks with nothing red
 * (kanban t_d8be10b3). Hence: nothing here is swallowed. A probe endpoint that
 * cannot answer fails the step, the source is recorded in the file, and a cache
 * that has stopped advancing raises a GitHub `::warning::` naming the date of
 * the measurement it is still serving.
 *
 * Usage:
 *   node scripts/snapshot-probes.mjs                      # cached read, no token
 *   PROBE_TOKEN=… node scripts/snapshot-probes.mjs        # live bulk probe
 *   PROBE_BASE=https://example.invalid/api/probe node scripts/snapshot-probes.mjs
 *
 * Exit codes: 0 wrote/skipped a snapshot, 1 the endpoint could not be read.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const outDir = path.join(root, 'data', 'probes');

/** Same target count the workflow always asked for. */
const LIMIT = 60;
/** A cached snapshot older than this is reported as stale, not published quietly. */
const STALE_CACHE_DAYS = 8;
const TIMEOUT_MS = 45_000;

const base = (process.env.PROBE_BASE || 'https://smmscout.com/api/probe').replace(/\/+$/, '');
const token = (process.env.PROBE_TOKEN || '').trim();

const pulledAt = new Date().toISOString();
const pullDate = pulledAt.slice(0, 10);
/** Cache-buster: both paths are CDN-fronted. */
const bust = `r=${Date.now()}`;

function fatal(message) {
	console.log(`::error title=Probe snapshot failed::${message}`);
	process.exit(1);
}

function warn(title, message) {
	console.log(`::warning title=${title}::${message}`);
}

/** One GET, body parsed only when it is JSON. Never throws for an HTTP status. */
async function get(url, headers = {}) {
	let res;
	try {
		res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
	} catch (err) {
		return { status: 0, error: err instanceof Error ? err.message : String(err), body: null };
	}
	const text = await res.text().catch(() => '');
	let body = null;
	try {
		body = JSON.parse(text);
	} catch {
		// Not JSON: keep the first bytes for the error message.
	}
	return { status: res.status, body, text };
}

/** Why the endpoint refused, in the words of its own body. */
function detail(r) {
	if (r.error) return r.error;
	const message = r.body && typeof r.body.error === 'string' ? r.body.error : '';
	if (message) return message;
	return (r.text || '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'no body';
}

const source = token ? 'live' : 'cache';
const url = token ? `${base}?limit=${LIMIT}&${bust}` : `${base}?cached=1&limit=${LIMIT}&${bust}`;
const headers = token ? { 'x-probe-token': token } : {};

console.log(`probing ${url.replace(/x-probe-token=[^&]*/, 'x-probe-token=<redacted>')} (source: ${source})`);

const res = await get(url, headers);

if (res.status === 0) {
	fatal(`probe endpoint unreachable: ${detail(res)} (${url})`);
}
if (res.status === 401 || res.status === 403) {
	// With a token configured, a refusal means the secret and the Pages variable
	// disagree. Without one, it means the guard stopped offering the token-free
	// cached read - either way the dataset cannot be produced by pretending.
	if (token) {
		fatal(
			`the bulk probe rejected x-probe-token (HTTP ${res.status}: ${detail(res)}) - the PROBE_TOKEN repo secret ` +
				`and the Pages PROBE_TOKEN variable no longer agree`,
		);
	}
	fatal(
		`the token-free cached read was refused (HTTP ${res.status}: ${detail(res)}) - this script depends on it, ` +
			`see functions/api/probe.ts in RelayStack/smmscout`,
	);
}
if (res.status !== 200) {
	fatal(`probe endpoint answered HTTP ${res.status}: ${detail(res)} (${url})`);
}
if (!res.body || typeof res.body !== 'object') {
	fatal(`probe endpoint answered HTTP 200 with a non-JSON body: ${detail(res)} (${url})`);
}
if (res.body.ok !== true) {
	fatal(`probe endpoint answered ok:false: ${detail(res)} (${url})`);
}
const results = res.body.results;
if (!Array.isArray(results)) {
	fatal(`probe endpoint answered without a results array (${url})`);
}
if (results.length === 0) {
	// A legitimately empty cache (every panel added since the last sweep) is
	// still not a dataset: publishing a dated file of zero rows would be a
	// silent stall dressed up as a snapshot.
	fatal(`probe endpoint returned 0 rows; an empty snapshot is not a measurement (${url})`);
}

const probedAt = typeof res.body.probed_at === 'string' ? res.body.probed_at : null;
if (!probedAt) {
	warn('Probe snapshot has no measurement date', `the endpoint answered without probed_at (${url}) - the file cannot say when these rows were measured`);
}

/** A fixed key order keeps the weekly diff readable and empty when nothing moved. */
const ROW_KEYS = ['domain', 'latency_ms', 'http_status', 'endpoint', 'auth', 'mismatch'];
const rows = results.map((row) => {
	const out = {};
	for (const key of ROW_KEYS) {
		if (row[key] !== undefined) out[key] = row[key];
	}
	return out;
});

const payload = {
	// When this file was pulled, and from where. `source: cache` rows are the
	// D1 cache's measurements, which may predate the pull.
	pulled_at: pulledAt,
	source,
	probed_at: probedAt,
	endpoint: `${base}`,
	limit: LIMIT,
	count: rows.length,
	results: rows,
};

if (source === 'cache' && probedAt) {
	const ageDays = (Date.parse(pulledAt) - Date.parse(probedAt)) / 86_400_000;
	if (Number.isFinite(ageDays) && ageDays > STALE_CACHE_DAYS) {
		warn(
			'Probe cache stale',
			`the token-free cache still says probed_at ${probedAt} (${Math.floor(ageDays)} days old). No PROBE_TOKEN is configured, ` +
				`so the site's own bulk probe is skipped too and the cache cannot advance; set PROBE_TOKEN as a repo secret here AND as ` +
				`the Pages variable in RelayStack/smmscout, then the next run measures live`,
		);
	}
}

fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, `probes-${pullDate}.json`);

// Re-running the same day must not churn the commit: compare what matters, not
// `pulled_at`.
if (fs.existsSync(outPath)) {
	try {
		const prev = JSON.parse(fs.readFileSync(outPath, 'utf8'));
		if (prev && prev.source === payload.source && prev.probed_at === payload.probed_at && JSON.stringify(prev.results) === JSON.stringify(payload.results)) {
			console.log(`::notice::data/probes/probes-${pullDate}.json already holds this snapshot (source: ${source}, probed_at: ${probedAt}, ${rows.length} rows) - unchanged`);
			process.exit(0);
		}
	} catch {
		// Unreadable file: overwrite it, the endpoint's answer is the source of truth.
	}
}

fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 1)}\n`);
console.log(`::notice::wrote data/probes/probes-${pullDate}.json (source: ${source}, probed_at: ${probedAt}, ${rows.length} rows)`);
