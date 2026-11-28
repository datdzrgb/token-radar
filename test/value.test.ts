// The valuation model: peer multiples follow the snapshot's own recorded-token market, growth and
// maturity tilt within their stated bands, and the growth x age diagnostic falls back cleanly.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenSnapshot } from '../lib/screen.ts';
import {
  MODEL,
  buildDiagnostics,
  buildPeerTable,
  buildValueContext,
  diagnose,
  growthBand,
  ageBand,
  median,
  percentile,
  valueOf,
} from '../lib/value.ts';
import { proto, snap, sealedSnapshot } from './helpers.ts';

/** A snapshot with recorded-token peers of known ratios plus candidates. */
function marketSnap() {
  // 20 Lending peers at ratios 0.05..1.0 (steps of 0.05) -> median 0.5, and enough mass that the
  // 95th percentile sits well under the single 900x Dexs outlier.
  const peers = Array.from({ length: 20 }, (_, i) =>
    proto({
      slug: `l${i}`,
      name: `Lend ${i}`,
      mcap_usd: (i + 1) * 5_000_000,
      symbol: `L${i}`,
      tvl_usd: 100_000_000,
    }),
  );
  return snap({
    protocols: [
      ...peers,
      proto({ slug: 'd1', name: 'Dex One', category: 'Dexs', mcap_usd: 9_000_000_000, symbol: 'D1', tvl_usd: 10_000_000 }),
      proto({ slug: 'cand', name: 'Cand', category: 'Lending', tvl_usd: 50_000_000 }),
      proto({ slug: 'cand-dex', name: 'Cand Dex', category: 'Dexs', tvl_usd: 50_000_000 }),
      proto({ slug: 'cand-none', name: 'Cand None', category: 'Unheard', tvl_usd: 50_000_000 }),
    ],
    watchlist: [],
  });
}

test('median and percentile are the nearest-rank definitions', () => {
  assert.equal(median([1, 2, 3]), 2);
  assert.equal(median([1, 2, 3, 4]), 2);
  assert.equal(percentile([10, 20, 30], 50, 0), 20);
  assert.equal(percentile([], 50, 7), 7);
});

test('peer table winsorises outliers and shrinks small categories to the global median', () => {
  const t = buildPeerTable(marketSnap());
  // Raw ratios: twenty Lending peers at 0.05..1.0, one Dexs peer at 900x. The 95th percentile of
  // all 21 ratios sits at the top lending peer, so the Dexs peer is clipped hard.
  const lending = t.by_category.get('Lending')!;
  assert.equal(lending.peers, 20);
  assert.equal(lending.median_ratio, 0.5);
  const dex = t.by_category.get('Dexs')!;
  assert.equal(dex.peers, 1);
  assert.ok(dex.median_ratio <= t.winsor_hi, 'dex median is clipped to the winsor bound');
  assert.ok(dex.median_ratio < 5, `the 900x outlier is tamed to ${dex.median_ratio}`);
  // Blending pulls the single-peer category toward the global median.
  const eff = t.ratioFor('Dexs');
  assert.ok(eff.ratio < dex.median_ratio, 'shrinkage pulls the single-peer ratio toward global');
  assert.equal(t.ratioFor('Unheard').source, 'global');
  assert.equal(t.ratioFor(null).source, 'global');
});

test('valueOf honours the growth and maturity bands', () => {
  const s = marketSnap();
  const ctx = buildValueContext(s, screenSnapshot(s).candidates);
  const p = proto({ category: 'Lending', tvl_usd: 100_000_000 });
  const base = valueOf(p, ctx);
  assert.ok(base.implied_value_usd > 0);

  const hot = valueOf({ ...p, change_7d: 9999 }, ctx);
  assert.equal(hot.growth_mult, 1 + (MODEL.growth_cap_pct / 100) * MODEL.growth_weight);
  const cold = valueOf({ ...p, change_7d: -9999 }, ctx);
  assert.equal(cold.growth_mult, 1 + (MODEL.growth_floor_pct / 100) * MODEL.growth_weight);
  const silent = valueOf({ ...p, change_7d: null }, ctx);
  assert.equal(silent.growth_mult, 1);

  const fresh = valueOf({ ...p, listed_at: '2026-10-14' }, ctx);
  const old = valueOf({ ...p, listed_at: '2019-11-14' }, ctx);
  const expectedFresh = Math.round((MODEL.maturity_floor + (31 / MODEL.maturity_full_days) * MODEL.maturity_range) * 1e4) / 1e4;
  assert.equal(fresh.maturity_mult, expectedFresh);
  assert.equal(old.maturity_mult, 1.2);
  assert.ok(old.implied_value_usd > fresh.implied_value_usd, 'age raises the implied value');

  const undated = valueOf({ ...p, listed_at: null }, ctx);
  assert.equal(undated.age_days, null);
  assert.equal(undated.effective_age_days, Math.round(ctx.imputed_age_days));
});

test('growth and age bands bucket the diagnostic cohorts', () => {
  assert.equal(growthBand(null), 'unreported');
  assert.equal(growthBand(-50), 'contracting');
  assert.equal(growthBand(0), 'steady');
  assert.equal(growthBand(10), 'growing');
  assert.equal(growthBand(100), 'surging');
  assert.equal(ageBand(10), 'new');
  assert.equal(ageBand(100), 'young');
  assert.equal(ageBand(400), 'established');
  assert.equal(ageBand(1000), 'veteran');
});

test('the diagnostic falls back from cohort to band to global', () => {
  // Four surging veterans make a cohort; one lonely contracting new member falls back.
  const mk = (slug: string, ch: number | null, listed: string | null) =>
    proto({ slug, category: 'Lending', change_7d: ch, listed_at: listed, tvl_usd: 50_000_000 });
  const s = snap({
    protocols: [
      proto({ slug: 'peer', name: 'Peer', mcap_usd: 20_000_000, symbol: 'P', tvl_usd: 100_000_000 }),
      mk('a', 50, '2020-01-01'),
      mk('b', 60, '2020-01-01'),
      mk('c', 70, '2020-01-01'),
      mk('d', 80, '2020-01-01'),
      mk('lonely', -50, '2026-11-01'),
    ],
  });
  const ctx = buildValueContext(s, screenSnapshot(s).candidates);
  const valued = screenSnapshot(s).candidates.map((c) => ({ p: c.protocol, v: valueOf(c.protocol, ctx) }));
  const diag = buildDiagnostics(valued);
  const a = valued.find((x) => x.p.slug === 'a')!;
  const dA = diagnose(a.p, a.v, diag);
  assert.equal(dA.basis, 'cohort');
  assert.equal(dA.cohort_size, 4);
  const lonely = valued.find((x) => x.p.slug === 'lonely')!;
  const dL = diagnose(lonely.p, lonely.v, diag);
  assert.notEqual(dL.basis, 'cohort');
  assert.ok(dL.diagnostic_usd > 0);
  assert.ok(Number.isFinite(dL.delta));
});

test('a band with no real peers besides the candidate never self-diagnoses', () => {
  // Four surging veterans form a cohort. Two contracting veterans share a real fallback band
  // (one peer each — enough), while one growing veteran's band holds only itself and must
  // fall through to the populated 'veteran' age band.
  const mk = (slug: string, ch: number | null) =>
    proto({ slug, category: 'Lending', change_7d: ch, listed_at: '2020-01-01', tvl_usd: 50_000_000 });
  const s = snap({
    protocols: [
      proto({ slug: 'peer', name: 'Peer', mcap_usd: 20_000_000, symbol: 'P', tvl_usd: 100_000_000 }),
      mk('a', 50), mk('b', 60), mk('c', 70), mk('d', 80),
      mk('e', -30), mk('f', -40),
      mk('lonely', 10),
    ],
  });
  const ctx = buildValueContext(s, screenSnapshot(s).candidates);
  const valued = screenSnapshot(s).candidates.map((c) => ({ p: c.protocol, v: valueOf(c.protocol, ctx) }));
  const diag = buildDiagnostics(valued);
  const by = (slug: string) => valued.find((x) => x.p.slug === slug)!;
  assert.equal(diagnose(by('a').p, by('a').v, diag).basis, 'cohort');
  for (const slug of ['e', 'f']) {
    const { p, v } = by(slug);
    const d = diagnose(p, v, diag);
    assert.equal(d.basis, 'growth', `${slug} diagnosed on basis ${d.basis}`);
    assert.equal(d.cohort_key, 'contracting|*');
    assert.equal(d.cohort_size, 2);
  }
  const { p: lp, v: lv } = by('lonely');
  const dL = diagnose(lp, lv, diag);
  assert.equal(dL.basis, 'age');
  assert.equal(dL.cohort_key, '*|veteran');
  assert.equal(dL.cohort_size, 7);
});

test('valueOf is deterministic', () => {
  const s = marketSnap();
  const ctx1 = buildValueContext(s, screenSnapshot(s).candidates);
  const ctx2 = buildValueContext(s, screenSnapshot(s).candidates);
  const p = proto({ slug: 'c', category: 'Lending' });
  assert.deepEqual(valueOf(p, ctx1), valueOf(p, ctx2));
});

test('sealed snapshot: every candidate gets a positive implied value and diagnostic', (t) => {
  const s = sealedSnapshot();
  if (s === null) return t.skip('no SNAPSHOT_FILE');
  const screen = screenSnapshot(s);
  const ctx = buildValueContext(s, screen.candidates);
  const valued = screen.candidates.map((c) => ({ p: c.protocol, v: valueOf(c.protocol, ctx) }));
  const diag = buildDiagnostics(valued);
  let cohortBasis = 0;
  for (const { p, v } of valued) {
    assert.ok(Number.isSafeInteger(v.implied_value_usd) && v.implied_value_usd > 0, p.slug);
    assert.ok(v.implied_value_usd <= MODEL.implied_max_usd, p.slug);
    // The factors stored in the payload are the ones priced: the detail-view equation and the
    // scenario rows must reproduce implied and baseline from them exactly.
    assert.equal(
      v.implied_value_usd,
      Math.max(1, Math.min(MODEL.implied_max_usd, Math.round(p.tvl_usd * v.peer_ratio * v.growth_mult * v.maturity_mult))),
      `${p.slug} shown factors do not reproduce implied`,
    );
    assert.equal(v.baseline_usd, Math.max(1, Math.round(p.tvl_usd * v.peer_ratio)), `${p.slug} baseline`);
    assert.ok(v.peer_ratio > 0 && v.peer_ratio <= ctx.peers.winsor_hi + 1e-9, `${p.slug} ratio ${v.peer_ratio}`);
    const d = diagnose(p, v, diag);
    assert.ok(d.diagnostic_usd > 0, p.slug);
    if (d.basis === 'cohort') cohortBasis++;
  }
  assert.ok(cohortBasis > valued.length / 2, 'most rows resolve to a real cohort');
  const members = diag.cohorts.reduce((n, c) => n + c.members, 0);
  assert.equal(members, valued.length);
});
