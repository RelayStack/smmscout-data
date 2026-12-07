// Reconcile the human-readable copy with the dataset before the consistency gate.
//
// The mirror publishes the panel count in prose and in a badge / JSON-LD block across
// README.md and docs/index.html. It was hand-written, so every growth spurt silently
// rotted it: 106 -> 129 (2026-08) shipped because verify.yml never runs on a bot push,
// and 193 -> 194 (2026-12-01) wedged the whole refresh behind 9 "claims 193 but the dataset
// has 194 panels" lines even though the pull itself was fine. Rewriting the claims from the
// dataset here means the count can only be wrong if this script is, and verify-consistency.mjs
// still runs afterwards as the independent check.
//
// Only count-shaped claims are rewritten. The leaderboard table and every other dated
// number in the copy are untouched: they carry scores/services/latency, and a blind
// number rewrite must never corrupt a number that is not a panel count.
//
// Usage:  node scripts/sync-claims.mjs [--check]
//   --check  report what is stale and exit 1 (writes nothing)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const check = process.argv.includes('--check');
const read = (p) => readFileSync(join(root, p), 'utf8');
const write = (p, t) => writeFileSync(join(root, p), t);

const data = JSON.parse(read('data/panels.json'));
const count = (data.panels ?? []).length;
if (!Number.isInteger(count) || count <= 0) {
	console.error(`sync-claims: dataset has no panels (${count})`);
	process.exit(1);
}

// A panel-count claim is the number a reader takes as the dataset size. Subset phrases
// ("the 10 panels with the most services") are not claims about the size — the same two
// guards verify-consistency.mjs applies.
const SUBSET_BEFORE = /(?:top|first|next|last|largest|biggest|fastest|slowest)\s+$/i;
const SUBSET_AFTER = /^\s+with the (?:most|fewest|highest|lowest|largest|smallest)\b/i;

const isSubset = (whole, index, length) => {
	const pre = whole.slice(Math.max(0, index - 12), index);
	const post = whole.slice(index + length, index + length + 32);
	return SUBSET_BEFORE.test(pre) || SUBSET_AFTER.test(post);
};

const PATTERNS = [
	{
		name: 'count-phrase',
		re: /(\d[\d,]{0,6})(\s*(?:SMM\s+)?panels\b)/gi,
		// (match, number, suffix, offset, whole)
		swap: (m, num, suffix, offset, whole) => (isSubset(whole, offset, m.length) ? m : `${count}${suffix}`),
	},
	{
		name: 'badge',
		re: /panels-(\d[\d,]{0,6})-/gi,
		swap: () => `panels-${count}-`,
	},
	{
		name: 'json-field',
		re: /("panels"\s*:\s*)(\d[\d,]{0,6})/gi,
		swap: (m, prefix) => `${prefix}${count}`,
	},
];

const FILES = ['README.md', 'docs/index.html'];
const changed = [];

for (const file of FILES) {
	const text = read(file);
	let out = text;
	for (const { name, re, swap } of PATTERNS) {
		re.lastIndex = 0;
		out = out.replace(re, (m, ...rest) => {
			const offset = rest[rest.length - 2];
			const whole = rest[rest.length - 1];
			const groups = rest.slice(0, -2);
			if (isSubset(whole, offset, m.length) && name === 'count-phrase') return m;
			const num = Number(String(groups[name === 'json-field' ? 1 : 0]).replace(/,/g, ''));
			if (num === count) return m;
			const rebuilt = swap(m, ...rest);
			if (rebuilt !== m) {
				changed.push(`${file} [${name}] ${JSON.stringify(m.trim())} -> ${JSON.stringify(rebuilt.trim())}`);
			}
			return rebuilt;
		});
	}
	if (out !== text && !check) write(file, out);
}

if (changed.length === 0) {
	console.log(`sync-claims: OK — every panel-count claim already says ${count}`);
	process.exit(0);
}
for (const c of changed) console.log(`sync-claims: ${check ? 'STALE' : 'rewrote'} ${c}`);
if (check) {
	console.error(`sync-claims: ${changed.length} stale panel-count claim(s) — run 'node scripts/sync-claims.mjs' and commit the result`);
	process.exit(1);
}
console.log(`sync-claims: rewrote ${changed.length} claim(s) to ${count} panels`);
