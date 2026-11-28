// The held-out peer diagnostic: a recorded peer's own mcap must never build the multiple it
// is scored on, the report must be deterministic, and the verdict is written from the numbers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdoutDiagnostic } from '../lib/holdout.ts';
import { proto, snap, sealedSnapshot } from './helpers.ts';

test('a held-out peer never prices itself', () => {
  // Two peers in 'Lending' at 0.1x and 2.0x. Scoring the cheap one must use the expensive
  // one's multiple, and vice versa — if a peer leaked into its own table both errors shrink.
  const s = snap({
    protocols: [
      proto({ slug: 'cheap', category: 'Lending', tvl_usd: 100_000_000, mcap_usd: 10_000_000 }),
      proto({ slug: 'dear', category: 'Lending', tvl_usd: 100_000_000, mcap_usd: 200_000_000 }),
    ],
  });
  const r = holdoutDiagnostic(s, 500);
  assert.equal(r.peers, 2);
  // Each was priced off the other: predicted mcaps land ~0.1x and ~2x of the target's own.
  // Either way the miss is multiplicative and above 1, never 1.0 (self-pricing).
  assert.ok(r.median_err_baseline > 1, 'a self-priced peer would report a perfect 1.0');
});

test('the report is deterministic and honest about the worse formula', (t) => {
  const s = sealedSnapshot();
  if (s === null) return t.skip('no SNAPSHOT_FILE');
  const a = holdoutDiagnostic(s, 500);
  const b = holdoutDiagnostic(s, 500);
  assert.deepEqual(a, b);
  const expectPeers = s.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0).length;
  assert.equal(a.peers, expectPeers);
  assert.ok(a.median_err_baseline > 1 && a.median_err_full > 1);
  assert.ok(a.within2_baseline >= 0 && a.within2_baseline <= 1);
  assert.equal(a.better, a.median_err_full < a.median_err_baseline ? 'full'
    : a.median_err_baseline < a.median_err_full ? 'baseline' : 'tie');
  assert.match(a.note, /missed (less|equally)/);
});
