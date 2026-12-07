#!/usr/bin/env node
/**
 * Regression test for scripts/snapshot-probes.mjs (kanban t_d8be10b3).
 *
 * The defect this guards is not a wrong snapshot - it is a snapshot step that
 * cannot fail. From 2026-11-10 the bulk probe answered 401, `curl -sf ... ||
 * true` wrote no file, the except branch printed and the job stayed green, so
 * `data/probes/` froze for five weeks with no red run anywhere. Every case
 * below asserts the *exit code*, because that is what GitHub reads.
 *
 * Dependency-free on purpose (node:http + child_process), like the rest of this
 * repo's CI: verify.yml runs it with plain node, no `npm install`.
 *
 * Run: node scripts/snapshot-probes.test.mjs
 */
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, 'snapshot-probes.mjs');
const repoScripts = here;

/** `{ status, body, contentType }` per path, set per case. */
const routes = new Map();
const server = createServer((req, res) => {
	const url = new URL(req.url, 'http://127.0.0.1');
	const route = routes.get(url.pathname) ?? { status: 404, body: { ok: false, error: 'not found' } };
	res.writeHead(route.status, { 'content-type': route.contentType ?? 'application/json' });
	res.end(typeof route.body === 'string' ? route.body : JSON.stringify(route.body));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}/api/probe`;

const pass = [];
const fail = [];
function check(name, ok, detail) {
	(ok ? pass : fail).push({ name, detail });
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` - ${detail}`}`);
}

/**
 * Run the script from a throwaway copy of the repo layout (it writes into
 * `../data/probes` relative to itself), so the real working tree is untouched.
 */
async function run({ env = {}, stdoutRoutes }) {
	const root = await mkdtemp(path.join(tmpdir(), 'snapshot-probes-test-'));
	await mkdir(path.join(root, 'scripts'), { recursive: true });
	await writeFile(path.join(root, 'scripts', 'snapshot-probes.mjs'), await readFile(script));
	for (const [p, r] of Object.entries(stdoutRoutes ?? {})) routes.set(p, r);
	const result = await new Promise((resolve) => {
		execFile(process.execPath, [path.join(root, 'scripts', 'snapshot-probes.mjs')], {
			cwd: root,
			env: { ...process.env, PATH: process.env.PATH, ...env },
			timeout: 30_000,
		}, (error, stdout, stderr) => resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr }));
	});
	const today = new Date().toISOString().slice(0, 10);
	let written = null;
	try {
		written = JSON.parse(await readFile(path.join(root, 'data', 'probes', `probes-${today}.json`), 'utf8'));
	} catch {
		written = null;
	}
	await rm(root, { recursive: true, force: true });
	return { ...result, written };
}

const rows = [
	{ domain: 'a.example', latency_ms: 120, http_status: 200 },
	{ domain: 'b.example', latency_ms: null, http_status: 0 },
];

// 1. A 401 must fail the step - this is the exact production condition.
routes.set('/api/probe', { status: 401, body: { ok: false, error: 'bulk probe requires x-probe-token; pass ?slug= for a single panel' } });
{
	const r = await run({ env: { PROBE_BASE: base } });
	check('401 fails the step', r.code === 1, `exit ${r.code}`);
	check('401 never writes a snapshot', r.written === null, JSON.stringify(r.written)?.slice(0, 120));
	check('401 is reported on stdout as ::error', /::error title=Probe snapshot failed::/.test(r.stdout), r.stdout.slice(0, 200));
}

// 2. A 404 (the acceptance case: "point the URL at a 404") must fail too.
routes.set('/api/probe', { status: 404, body: '<!doctype html><h1>not found</h1>', contentType: 'text/html' });
{
	const r = await run({ env: { PROBE_BASE: base } });
	check('404 fails the step', r.code === 1, `exit ${r.code}`);
	check('404 never writes a snapshot', r.written === null, 'wrote a file');
}

// 3. An unreachable host fails rather than passing silently.
{
	const r = await run({ env: { PROBE_BASE: 'http://127.0.0.1:9/api/probe' } });
	check('unreachable endpoint fails the step', r.code === 1, `exit ${r.code}`);
}

// 4. 200 with an empty results array is a stall, not a measurement.
routes.set('/api/probe', { status: 200, body: { ok: true, source: 'cache', probed_at: '2026-12-01T00:00:00.000Z', results: [] } });
{
	const r = await run({ env: { PROBE_BASE: base } });
	check('empty results array fails the step', r.code === 1, `exit ${r.code}`);
}

// 5. Happy path, cached: writes a dated file that records its source.
routes.set('/api/probe', { status: 200, body: { ok: true, source: 'cache', probed_at: new Date().toISOString(), results: rows } });
{
	const r = await run({ env: { PROBE_BASE: base } });
	check('cached read writes a snapshot', r.code === 0 && r.written !== null, `exit ${r.code}`);
	check('snapshot records source: cache', r.written?.source === 'cache', JSON.stringify(r.written?.source));
	check('snapshot records the measurement date', typeof r.written?.probed_at === 'string', JSON.stringify(r.written?.probed_at));
	check('snapshot keeps every row', r.written?.results?.length === 2, JSON.stringify(r.written?.results?.length));
	check('fresh cache raises no staleness warning', !/Probe cache stale/.test(r.stdout), r.stdout.slice(0, 200));
}

// 6. A stale cache is written but warns with the measurement date it is serving.
routes.set('/api/probe', { status: 200, body: { ok: true, source: 'cache', probed_at: '2026-01-01T00:00:00.000Z', results: rows } });
{
	const r = await run({ env: { PROBE_BASE: base } });
	check('stale cache still writes the snapshot', r.code === 0 && r.written !== null, `exit ${r.code}`);
	check('stale cache warns instead of staying silent', /::warning title=Probe cache stale::/.test(r.stdout), r.stdout.slice(0, 200));
	check('stale warning names the measurement date', /2026-01-01T00:00:00\.000Z/.test(r.stdout), 'date absent from warning');
}

// 7. With a token the live bulk probe is used, and the token is sent as a header.
routes.set('/api/probe', { status: 200, body: { ok: true, source: 'live', probed_at: new Date().toISOString(), results: rows } });
{
	const seen = [];
	server.prependListener('request', (req) => seen.push(req.headers['x-probe-token']));
	const r = await run({ env: { PROBE_BASE: base, PROBE_TOKEN: 'sekrit' } });
	server.removeAllListeners('request');
	server.on('request', (req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		const route = routes.get(url.pathname) ?? { status: 404, body: { ok: false, error: 'not found' } };
		res.writeHead(route.status, { 'content-type': route.contentType ?? 'application/json' });
		res.end(typeof route.body === 'string' ? route.body : JSON.stringify(route.body));
	});
	check('token path writes a snapshot', r.code === 0 && r.written?.source === 'live', `exit ${r.code} source ${r.written?.source}`);
	check('token path sends x-probe-token', seen.includes('sekrit'), JSON.stringify(seen));
	check('token path never logs the token', !r.stdout.includes('sekrit') && !r.stderr.includes('sekrit'), 'token leaked to the log');
}

server.close();
console.log(`\n${pass.length} passed, ${fail.length} failed`);
if (fail.length) {
	for (const f of fail) console.log(`  ${f.name}: ${f.detail}`);
	process.exit(1);
}
