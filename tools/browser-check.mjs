#!/usr/bin/env node
// browser-check.mjs — a repeatable file:// render check and screenshot tool for the dashboard,
// using only Node's standard library and a real Chrome binary (capture-time only; the page
// itself never needs a browser that speaks a protocol).
//
//   node tools/browser-check.mjs                 run the render checks against out/dashboard
//   node tools/browser-check.mjs --capture       run the checks, then write the three captures
//   node tools/browser-check.mjs --dir X         dashboard dir (default: out/dashboard)
//   node tools/browser-check.mjs --shots Y       screenshot dir (default: screenshots)
//   CHROME_BIN=/path/to/chrome node tools/browser-check.mjs
//
// Asserts: the board renders every row, search narrows it, the watchlist filter counts 40,
// a numeric sort reorders by value, a detail page shows the equation and all seven steps and
// navigates back to the board, and no resource on the page was fetched over the network.

import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const CAPTURE = args.includes('--capture');
const dashDir = resolve(root, flag('--dir', 'out/dashboard'));
const shotsDir = resolve(root, flag('--shots', 'screenshots'));
const pageBase = `file://${dashDir}/index.html`;

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/home/ubuntu/.local/bin/google-chrome',
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
].filter(Boolean);

function findChrome() {
  for (const bin of CHROME_CANDIDATES) {
    try {
      const v = execFileSync(bin, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return { bin, version: v };
    } catch { /* not here */ }
  }
  throw new Error(`no Chrome found; set CHROME_BIN (tried ${CHROME_CANDIDATES.join(', ')})`);
}

const { bin, version } = findChrome();
process.stderr.write(`browser-check: ${bin} (${version})\n`);

const profile = mkdtempSync(join(tmpdir(), 'tr-chrome-'));
const chrome = spawn(bin, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--disable-gpu',
  '--no-sandbox',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wsUrl = await new Promise((res, rej) => {
  let buf = '';
  const timer = setTimeout(() => rej(new Error('Chrome never printed a DevTools address')), 15000);
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(timer); res(m[1]); }
  });
  chrome.on('exit', () => rej(new Error(`Chrome exited early: ${buf.slice(-500)}`)));
});

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('WebSocket failed')); });

let nextId = 1;
const pending = new Map();
const eventWaiters = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id !== undefined) {
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.rej(new Error(`${p.method}: ${msg.error.message}`)) : p.res(msg.result); }
  } else {
    for (let i = eventWaiters.length - 1; i >= 0; i--) {
      if (eventWaiters[i].method === msg.method) { eventWaiters.splice(i, 1)[0].res(msg.params); }
    }
  }
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = nextId++;
  pending.set(id, { res, rej, method });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const waitEvent = (method, timeoutMs = 10000) => new Promise((res, rej) => {
  const w = { method, res };
  eventWaiters.push(w);
  setTimeout(() => rej(new Error(`timed out waiting for ${method}`)), timeoutMs);
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = sessionId;
await send('Page.enable', {}, S);
await send('Runtime.enable', {}, S);

async function evaluate(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, S);
  if (r.exceptionDetails) throw new Error(`page threw: ${JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)}`);
  return r.result.value;
}

async function waitFor(expression, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(expression)) return;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`waitFor timed out: ${expression}`);
}

async function navigate(url) {
  const loaded = waitEvent('Page.loadEventFired').catch(() => {});
  await send('Page.navigate', { url }, S);
  await loaded;
  await waitFor('document.readyState === "complete" && !!document.querySelector("tbody")');
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  process.stderr.write(`${ok ? '  ok ' : 'FAIL '} ${name}${detail ? ` — ${detail}` : ''}\n`);
};

// --- 1. the board renders --------------------------------------------------
await navigate(`${pageBase}#/`);
check('board renders all rows', await evaluate(`document.querySelectorAll('tbody tr[data-slug]').length === window.RADAR.rows.length`),
  await evaluate(`document.querySelector('.count').textContent`));

// --- 2. search narrows the table -------------------------------------------
await evaluate(`(() => { const i = document.querySelector('input[type=search]');
  i.value = 'gauntlet'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
check('search narrows the board', await evaluate(`document.querySelectorAll('tbody tr[data-slug]').length === 1 && document.querySelector('tbody tr').dataset.slug === 'gauntlet'`));

// --- 3. the watchlist filter counts 40 --------------------------------------
await evaluate(`location.hash = '#/'; true`);
await waitFor(`document.querySelector('input[type=search]').value === ''`);
await evaluate(`(() => { const s = document.querySelectorAll('select')[0];
  s.value = 'watch'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await waitFor(`document.querySelector('.count').textContent.startsWith('40')`);
check('watchlist filter counts 40 of 198', await evaluate(`document.querySelectorAll('tbody tr[data-slug]').length === 40`));

// --- 4. a numeric column sorts by value -------------------------------------
await evaluate(`location.hash = '#/'; true`);
await waitFor(`document.querySelector('.count').textContent.startsWith('198')`);
await evaluate(`(() => { const b = [...document.querySelectorAll('th .sort')].find((x) => x.textContent === 'TVL'); b.click(); return true; })()`);
await waitFor(`location.hash.includes('sort=tvl_usd')`);
const tvlSorted = await evaluate(`(() => {
  const vals = [...document.querySelectorAll('tbody tr[data-slug]')].map((tr) => window.RADAR.rows.find((r) => r.slug === tr.dataset.slug).tvl_usd);
  return vals.length === 198 && vals.every((v, i) => i === 0 || vals[i - 1] >= v) && vals[0] === Math.max(...window.RADAR.rows.map((r) => r.tvl_usd));
})()`);
check('TVL sorts descending by real value', tvlSorted);

// --- 5. detail renders, then navigates back ---------------------------------
const topSlug = await evaluate(`window.RADAR.rows[0].slug`);
await evaluate(`location.hash = '#/p/${topSlug}'; true`);
await waitFor(`document.querySelectorAll('.eq tr').length >= 5 && document.querySelectorAll('.plan li').length === 7`);
check('detail shows the equation and seven steps', true, `#/p/${topSlug}`);
// diagnostic_delta is implied/diagnostic − 1 — the model's distance from the
// cohort, so the detail line must read 'model ±N% vs cohort', never the reverse.
check('delta direction is model vs cohort',
  await evaluate(`(() => {
    const r = window.RADAR.rows.find((x) => x.slug === '${topSlug}');
    const d = r.implied_value_usd / r.diagnostic_usd - 1;
    return Math.abs(d - r.diagnostic_delta) < 0.0001 &&
      document.querySelectorAll('.cond')[1].textContent.includes('model ' + window.TR.shareDelta(r.diagnostic_delta) + ' vs cohort');
  })()`));
await evaluate(`document.querySelector('.detail-nav .back').click(); true`);
await waitFor(`document.querySelectorAll('tbody tr[data-slug]').length === 198`);
check('back navigation returns to the board', await evaluate(`!location.hash.startsWith('#/p/')`),
  await evaluate(`location.hash`));

// --- 5b. est. spend prices all four pre-cadence transactions ------------------
// Setup costs two transactions and each of the first two interactions one (steps
// 2-4); the spend strip must count all four plus the weekly fees of the hold.
const ethSlug = await evaluate(`(window.RADAR.rows.find((r) => r.farm && r.farm.chain === 'Ethereum') || {}).slug`);
await evaluate(`location.hash = '#/p/${ethSlug}'; true`);
await waitFor(`document.querySelector('.spend') !== null`);
check('est. spend counts setup plus first two interactions (Ethereum row)',
  await evaluate(`(() => {
    const f = window.RADAR.rows.find((x) => x.slug === '${ethSlug}').farm;
    const weeks = Math.max(1, Math.ceil(f.hold_days / 7));
    const expect = '≈' + window.TR.usd(f.tx_usd * 4 + f.weekly_usd * weeks);
    return document.querySelector('.spend').textContent.includes(expect);
  })()`), `#/p/${ethSlug}`);

// --- 6. nothing on the page came over the network ----------------------------
const remote = await evaluate(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => !n.startsWith('file:'))`);
check('no remote requests', Array.isArray(remote) && remote.length === 0,
  remote && remote.length ? remote.join(', ') : 'all resources are file:');

// --- captures ---------------------------------------------------------------
if (CAPTURE) {
  mkdirSync(shotsDir, { recursive: true });
  const shots = [
    { name: '01-board.png', url: `${pageBase}#/`, w: 1400, h: 1000 },
    { name: '02-detail.png', url: `${pageBase}#/p/${topSlug}`, w: 1400, h: 1440 },
    { name: '03-filtered.png', url: `${pageBase}#/?wl=watch&sort=tvl_usd&dir=desc`, w: 1400, h: 1000 },
  ];
  for (const s of shots) {
    await send('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: 1, mobile: false }, S);
    await navigate(s.url);
    await new Promise((r) => setTimeout(r, 400));
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, S);
    const file = join(shotsDir, s.name);
    writeFileSync(file, Buffer.from(data, 'base64'));
    process.stderr.write(`shot  ${s.name} — ${s.w}x${s.h}\n`);
  }
}

const failed = results.filter((r) => !r.ok);
process.stderr.write(failed.length === 0 ? `browser-check: all ${results.length} checks passed\n` : `browser-check: ${failed.length} of ${results.length} FAILED\n`);

ws.close();
chrome.kill();
process.exit(failed.length === 0 ? 0 : 1);
