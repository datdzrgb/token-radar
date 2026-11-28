// token-radar-01 entry: reads the sealed snapshot, ranks every screened pre-token candidate by an
// implied launch value, and writes the board, the dashboard's data, the dashboard itself and the
// dossier the judge reads.
//
//   node main.ts --input <snapshot.json|dir>   writes to /output (or $MAKEFUN_OUTPUT_DIR)
//
// Runs on Node 22's own TypeScript with the standard library only; the only vendored file is the
// kit's makefun-board helper, byte for byte.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot, SnapshotError } from './lib/snapshot.ts';
import type { Snapshot } from './lib/snapshot.ts';
import { boardIssue, buildBoard, dataScript, payloadScript } from './lib/board.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's caps (reference/gate.json): text_max_bytes shapes the dossier, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

/** --name <value> or --name=<value> out of argv, else the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}; pass --input <snapshot.json|dir> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

let snapshot: Snapshot;
try {
  snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
} catch (err) {
  process.stderr.write(`token radar: ${err instanceof SnapshotError ? err.message : String(err)}\n`);
  process.exit(2);
}

const { board, radar } = buildBoard(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the board fails the gate's own rules: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

// The dashboard and its screenshots ship in the repository: copy them verbatim so the dossier the
// scorer rebuilds matches byte for byte. The page's generated payload (z-data.js) is written beside
// the page; the screenshots and the dossier arrive when the captures exist.
const dashSrc = join(here, 'dashboard');
const shotSrc = join(here, 'screenshots');
const hasDash = existsSync(dashSrc);
const hasShots = existsSync(shotSrc);
let wrote = 'board.json, data.js';
if (hasDash) {
  const dashOut = join(out, 'dashboard');
  cpSync(dashSrc, dashOut, { recursive: true });
  writeFileSync(join(dashOut, 'z-data.js'), payloadScript(radar));
  wrote += ', dashboard/ (with z-data.js)';
}
if (hasShots) {
  cpSync(shotSrc, join(out, 'screenshots'), { recursive: true });
  wrote += `, screenshots/ (${readdirSync(join(out, 'screenshots')).length} images)`;
}
if (hasDash && hasShots) {
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }),
  );
  wrote += ' and dossier.json';
} else {
  wrote += '; screenshots/ are not in the repository yet, so no dossier';
}
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols -> ${board.length} board rows ` +
    `(${radar.counts.recorded_token} record a token, ${radar.counts.excluded} screened out); wrote ${wrote} to ${out}\n`,
);
