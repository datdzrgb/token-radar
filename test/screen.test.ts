// Screening: recorded-token protocols are kept apart, each watchlist rule is applied, every
// exclusion carries its reason, and the house watchlist is always honoured.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizedName, recordsToken, screenSnapshot } from '../lib/screen.ts';
import { proto, snap, sealedSnapshot } from './helpers.ts';

test('recordsToken is set by any of the three token fields', () => {
  assert.equal(recordsToken(proto()), false);
  assert.equal(recordsToken(proto({ gecko_id: 'x' })), true);
  assert.equal(recordsToken(proto({ symbol: 'X' })), true);
  assert.equal(recordsToken(proto({ mcap_usd: 1 })), true);
});

test('each watchlist rule excludes with a readable reason', () => {
  const s = snap({
    protocols: [
      proto({ slug: 'ver', name: 'Alpha V2' }),
      proto({ slug: 'ver2', name: 'Beta 2.0' }),
      proto({ slug: 'wrap', name: 'Wrapped Gamma' }),
      proto({ slug: 'stake', name: 'Delta Staked ETH' }),
      proto({ slug: 'cex', name: 'Binance Earn' }),
      proto({ slug: 'cex2', name: 'bybit pool' }),
      proto({ slug: 'bridge', category: 'Bridge' }),
      proto({ slug: 'lst', category: 'Liquid Staking' }),
      proto({ slug: 'cexcat', category: 'CEX' }),
      proto({ slug: 'clean' }),
    ],
  });
  const screen = screenSnapshot(s);
  const codes = new Map(screen.excluded.map((e) => [e.protocol.slug, e.exclusions.map((x) => x.code)]));
  assert.deepEqual(codes.get('ver'), ['versioned_name']);
  assert.deepEqual(codes.get('ver2'), ['versioned_name']);
  assert.deepEqual(codes.get('wrap'), ['wrapped_or_staked_name']);
  assert.deepEqual(codes.get('stake'), ['wrapped_or_staked_name']);
  assert.deepEqual(codes.get('cex'), ['exchange_brand']);
  assert.deepEqual(codes.get('cex2'), ['exchange_brand']);
  assert.deepEqual(codes.get('bridge'), ['excluded_category']);
  assert.deepEqual(codes.get('lst'), ['excluded_category']);
  assert.deepEqual(codes.get('cexcat'), ['excluded_category']);
  assert.deepEqual(screen.candidates.map((c) => c.protocol.slug), ['clean']);
});

test('a sibling of a recorded-token line is excluded as token family', () => {
  const s = snap({
    protocols: [
      proto({ slug: 'parent', name: 'SolvBTC', gecko_id: 'solvbtc', symbol: 'SOLVBTC', mcap_usd: 100 }),
      proto({ slug: 'solv-lsts', name: 'SolvBTC LSTs' }),
      proto({ slug: 'unrelated', name: 'Plain Pool' }),
    ],
  });
  const screen = screenSnapshot(s);
  const fam = screen.excluded.find((e) => e.protocol.slug === 'solv-lsts');
  assert.ok(fam !== undefined && fam.exclusions.some((x) => x.code === 'token_family'));
  assert.deepEqual(screen.candidates.map((c) => c.protocol.slug), ['unrelated']);
});

test('a watchlist slug is a candidate even where the screen would exclude it', () => {
  const s = snap({
    protocols: [proto({ slug: 'odd', name: 'Odd V2' })],
    watchlist: ['odd'],
  });
  const screen = screenSnapshot(s);
  assert.deepEqual(screen.candidates.map((c) => c.protocol.slug), ['odd']);
  assert.ok(screen.candidates[0]!.flags.some((f) => f.includes('watchlist')));
});

test('pegged names and missing fields become flags, not exclusions', () => {
  const s = snap({
    protocols: [proto({ slug: 'usd-x', name: 'USDX', category: 'CDP', listed_at: null, change_7d: null })],
  });
  const screen = screenSnapshot(s);
  const c = screen.candidates[0]!;
  assert.equal(c.status, 'candidate');
  assert.ok(c.flags.some((f) => f.includes('fiat-pegged')));
  assert.ok(c.flags.some((f) => f.includes('no listing date')));
  assert.ok(c.flags.some((f) => f.includes('no 7-day')));
});

test('normalizedName folds case, punctuation and repeats', () => {
  assert.equal(normalizedName('Aave-horizon  RWA!'), 'aave horizon rwa');
  assert.equal(normalizedName('  USDT0  '), 'usdt0');
});

test('sealed snapshot: all 40 watchlist slugs screen as candidates', (t) => {
  const s = sealedSnapshot();
  if (s === null) return t.skip('no SNAPSHOT_FILE');
  const screen = screenSnapshot(s);
  const cand = new Set(screen.candidates.map((c) => c.protocol.slug));
  for (const slug of s.watchlist) assert.ok(cand.has(slug), `${slug} must be a candidate`);
  assert.equal(screen.candidates.length, 198);
  assert.equal(screen.recorded.length, 416);
  assert.equal(screen.excluded.length, 144);
  for (const e of screen.excluded) assert.ok(e.exclusions.length > 0, `${e.protocol.slug} excluded without a reason`);
});
