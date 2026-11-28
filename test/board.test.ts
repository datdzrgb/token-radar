// The board itself: ranks are a strict 1..N over non-increasing implied values, the watchlist is
// covered, the self-check agrees, the payload parses, and a second run writes the same bytes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardIssue, buildBoard, dataScript } from '../lib/board.ts';
import { proto, snap, sealedSnapshot } from './helpers.ts';

test('a small authored snapshot produces a ranked board with plans', () => {
  const s = snap({
    protocols: [
      proto({ slug: 'peer', name: 'Peer', mcap_usd: 20_000_000, symbol: 'P', tvl_usd: 100_000_000 }),
      proto({ slug: 'big', name: 'Big', tvl_usd: 60_000_000 }),
      proto({ slug: 'small', name: 'Small', tvl_usd: 6_000_000 }),
      proto({ slug: 'nopeer', name: 'No Peer', category: 'Dexs', tvl_usd: 30_000_000 }),
      proto({ slug: 'out', name: 'Out Bridge', category: 'Bridge' }),
    ],
    watchlist: ['big'],
  });
  const { board, radar } = buildBoard(s);
  assert.equal(board.length, 3, 'the bridge category is screened out');
  assert.equal(board[0]!.slug, 'big', 'larger TVL ranks first at equal multiple');
  assert.equal(board[0]!.rank, 1);
  assert.equal(board[0]!.watchlist, true);
  // 'Lending' has a recorded peer: provenance is the category, ratio near the peer's 0.2x.
  assert.equal(board[0]!.peer_source, 'category');
  assert.equal(board[0]!.peer_count, 1);
  assert.ok(Math.abs(board[0]!.peer_median - 0.2) < 0.01);
  // 'Dexs' has none: provenance must read 'global', not a phantom category multiple.
  const nopeer = board.find((r) => r.slug === 'nopeer')!;
  assert.equal(nopeer.peer_source, 'global');
  assert.equal(nopeer.peer_count, 0);
  assert.equal(nopeer.peer_ratio, radar.peer_model.global_ratio);
  assert.ok(board[0]!.implied_value_usd > board[board.length - 1]!.implied_value_usd);
  assert.equal(board.find((r) => r.slug === 'small')!.below_floor, true);
  for (const r of board) {
    assert.ok(r.farm_steps.length >= 3);
    assert.ok(r.baseline_usd > 0);
    assert.ok(r.diagnostic.diagnostic_usd > 0);
    assert.equal(r.token_record, 'none');
  }
  assert.equal(radar.counts.watchlist, 1);
  assert.equal(radar.excluded.length, 1);
});

test('boardIssue catches a missing watchlist slug and a rising value', () => {
  const mkRow = (rank: number, slug: string, v: number) => ({
    rank,
    slug,
    name: slug,
    implied_value_usd: v,
    farm_steps: ['a'.repeat(30), 'b'.repeat(30), 'c'.repeat(30)],
    token_record: 'none' as const,
    watchlist: false,
    below_floor: false,
    category: 'Lending',
    chains: [],
    tvl_usd: 1,
    change_7d: null,
    listed_at: null,
    age_days: null,
    baseline_usd: v,
    peer_ratio: 1,
    peer_median: 1,
    peer_count: 1,
    growth_mult: 1,
    maturity_mult: 1,
    diagnostic: { cohort_key: 'k', cohort_size: 1, cohort_median_ratio: 1, diagnostic_usd: v, delta: 0, basis: 'global' as const },
    flags: [],
    farm: { chain: null, wallet: 'a wallet', tx_usd: 1, capital_usd: 1, weekly_usd: 1, hold_days: 1 },
  });
  const good = Array.from({ length: 100 }, (_, i) => mkRow(i + 1, `r${i}`, 1000 - i));
  const s = snap({ protocols: good.map((r) => proto({ slug: r.slug, name: r.name })), watchlist: [] });
  assert.equal(boardIssue(good, s), null);
  const missing = snap({ watchlist: ['not-there'] });
  assert.match(boardIssue(good, missing)!, /watchlist/);
  const rising = [...good];
  rising[50] = mkRow(51, 'r50', 10_000);
  assert.match(boardIssue(rising, s)!, /rises|rank/);
  const flat = good.map((r, i) => mkRow(i + 1, `r${i}`, 42));
  assert.match(boardIssue(flat, s)!, /ranks nothing|same implied/);
});

test('sealed snapshot: the board meets every gate rule and is deterministic', (t) => {
  const s = sealedSnapshot();
  if (s === null) return t.skip('no SNAPSHOT_FILE');
  const { board, radar } = buildBoard(s);
  assert.equal(boardIssue(board, s), null);
  assert.ok(board.length >= 100);
  const slugs = new Set(board.map((r) => r.slug));
  assert.equal(slugs.size, board.length);
  for (const w of s.watchlist) assert.ok(slugs.has(w), `watchlist ${w} uncovered`);
  for (let i = 0; i < board.length; i++) {
    assert.equal(board[i]!.rank, i + 1);
    assert.ok(board[i]!.implied_value_usd > 0 && board[i]!.implied_value_usd <= 100_000_000_000_000);
    if (i > 0) assert.ok(board[i]!.implied_value_usd <= board[i - 1]!.implied_value_usd);
  }
  assert.ok(board.filter((r) => !r.watchlist).length >= 60, 'the floor is never the whole board');
  // The payload parses back and reports the same counts.
  const js = dataScript(radar);
  const data = JSON.parse(js.slice(js.indexOf('window.RADAR=') + 13, js.lastIndexOf(';')));
  assert.equal(data.rows.length, board.length);
  assert.equal(data.counts.watchlist, s.watchlist.length);
  assert.ok(data.methodology.length >= 5);
  assert.ok(data.cohorts.length > 0);
  // Every payload row carries real peer provenance: 'category' only where the peer model
  // lists that category, 'global' otherwise — the detail view's wording depends on it.
  const cats = new Set(data.peer_model.categories.map((c: { category: string }) => c.category));
  for (const r of data.rows) {
    assert.ok(r.peer_source === 'category' || r.peer_source === 'global', `${r.slug} lacks peer_source`);
    assert.equal(r.peer_source === 'category', cats.has(r.category ?? '(none)'), `${r.slug} provenance ${r.peer_source} vs categories`);
  }
  // The held-out check priced listed peers without their own mcaps: exactly the protocols
  // with a positive mcap and positive TVL, never more.
  const expectPeers = s.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0).length;
  assert.equal(data.holdout.peers, expectPeers);
  assert.ok(data.holdout.median_err_baseline > 1 && data.holdout.median_err_full > 1);
  assert.match(data.holdout.note, /missed (less|equally)/);
  // Two runs write the same bytes.
  const again = buildBoard(s);
  assert.equal(JSON.stringify(again.board), JSON.stringify(board));
  assert.equal(dataScript(again.radar), js);
});
