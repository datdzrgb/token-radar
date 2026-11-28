// The snapshot reader: accepts the sealed shape, normalises the nullable fields, refuses the rest.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageDays, daysBetween, parseSnapshot, SnapshotError } from '../lib/snapshot.ts';
import { proto, sealedSnapshot } from './helpers.ts';

test('parseSnapshot reads a minimal valid document', () => {
  const s = parseSnapshot(
    JSON.stringify({
      as_of: '2026-11-14',
      source: 'fixture',
      floor_usd: 50_000_000,
      protocols: [proto({ slug: 'a', name: 'A' })],
      watchlist: ['a'],
    }),
  );
  assert.equal(s.protocols.length, 1);
  assert.equal(s.protocols[0]!.slug, 'a');
  assert.deepEqual(s.watchlist, ['a']);
});

test('parseSnapshot normalises bad nullable fields to null/empty', () => {
  const s = parseSnapshot(
    JSON.stringify({
      as_of: '2026-11-14',
      source: 'fixture',
      floor_usd: 1,
      protocols: [
        {
          slug: 'a',
          name: 'A',
          category: 7,
          chains: ['Ethereum', 3],
          tvl_usd: 5,
          change_7d: 'x',
          mcap_usd: NaN,
          listed_at: '',
          gecko_id: null,
          symbol: null,
        },
      ],
      watchlist: [],
    }),
  );
  const p = s.protocols[0]!;
  assert.equal(p.category, null);
  assert.deepEqual(p.chains, ['Ethereum']);
  assert.equal(p.change_7d, null);
  assert.equal(p.mcap_usd, null);
  assert.equal(p.listed_at, null);
});

test('parseSnapshot refuses malformed documents', () => {
  assert.throws(() => parseSnapshot('not json'), SnapshotError);
  assert.throws(() => parseSnapshot('[1]'), SnapshotError);
  assert.throws(() => parseSnapshot('{"as_of":"x"}'), SnapshotError);
  const missing = JSON.stringify({ as_of: '2026-11-14', source: 'f', floor_usd: 1, protocols: [], watchlist: ['ghost'] });
  assert.throws(() => parseSnapshot(missing), /not in protocols/);
  const dup = JSON.stringify({
    as_of: '2026-11-14',
    source: 'f',
    floor_usd: 1,
    protocols: [proto({ slug: 'a' }), proto({ slug: 'a', name: 'B' })],
    watchlist: [],
  });
  assert.throws(() => parseSnapshot(dup), /twice/);
});

test('daysBetween and ageDays count whole clamped days', () => {
  assert.equal(daysBetween('2026-11-01', '2026-11-14'), 13);
  assert.equal(daysBetween('2026-11-14', '2026-11-01'), 0);
  assert.equal(daysBetween(null, '2026-11-01'), null);
  assert.equal(daysBetween('2026-13-99', '2026-11-01'), null);
  assert.equal(ageDays('2026-11-14', '2026-05-14'), 184);
  assert.equal(ageDays('2026-11-14', null), null);
});

test('sealed snapshot parses with its documented shape', (t) => {
  const s = sealedSnapshot();
  if (s === null) return t.skip('no SNAPSHOT_FILE');
  assert.equal(s.protocols.length, 758);
  assert.equal(s.watchlist.length, 40);
  assert.equal(s.floor_usd, 50_000_000);
  for (const p of s.protocols) {
    assert.ok(p.tvl_usd >= 5_000_000, `${p.slug} below the file's own $5M floor`);
  }
});
