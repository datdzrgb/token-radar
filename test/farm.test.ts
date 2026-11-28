// Farm plans: every step carries a cost and a time, the action follows the protocol's category and
// chain, position size follows its TVL, and the strings stay inside the gate's 20..600 characters.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainProfile, farmSteps, holdDays, playFor, positionSizeUsd } from '../lib/farm.ts';
import { proto, sealedSnapshot } from './helpers.ts';
import { screenSnapshot } from '../lib/screen.ts';

test('every chain name resolves to a usable profile', () => {
  const sol = chainProfile('Solana');
  assert.equal(sol.evm, false);
  assert.ok(sol.tx_usd > 0);
  assert.ok(sol.wallet.length > 0);
  assert.equal(chainProfile('Ethereum').evm, true);
  // Unknown names fall back to a low-fee EVM assumption.
  assert.equal(chainProfile('Mystery Chain 9000').evm, true);
  assert.equal(chainProfile(null).tx_usd > 0, true);
});

test('position size and hold window follow TVL and age', () => {
  assert.equal(positionSizeUsd(2_000_000_000), 250);
  assert.equal(positionSizeUsd(300_000_000), 200);
  assert.equal(positionSizeUsd(60_000_000), 150);
  assert.equal(positionSizeUsd(20_000_000), 100);
  assert.equal(positionSizeUsd(6_000_000), 75);
  assert.equal(holdDays(30), 75);
  assert.equal(holdDays(200), 60);
  assert.equal(holdDays(900), 45);
  assert.equal(holdDays(null), 45);
});

test('the action differs by category', () => {
  const lend = farmSteps(proto({ slug: 'l', category: 'Lending' }), 100, true);
  const dex = farmSteps(proto({ slug: 'd', category: 'Dexs' }), 100, true);
  const pred = farmSteps(proto({ slug: 'p', category: 'Prediction Market' }), 100, true);
  assert.match(lend[2]!, /collateral|borrow/);
  assert.match(dex[2]!, /liquidity|pool/);
  assert.match(pred[2]!, /markets|positions/);
  assert.notEqual(lend[2], dex[2]);
});

test('every step carries a cost and a time inside the gate bounds', (t) => {
  const s = sealedSnapshot();
  if (s === null) return t.skip('no SNAPSHOT_FILE');
  const screen = screenSnapshot(s);
  assert.equal(screen.candidates.length, 198);
  for (const c of screen.candidates) {
    const steps = farmSteps(c.protocol, null, screen.watchlistMembers.has(c.protocol.slug), s.floor_usd);
    assert.ok(steps.length >= 3 && steps.length <= 12, c.protocol.slug);
    for (const step of steps) {
      const trim = step.trim();
      assert.ok(trim.length >= 20 && trim.length <= 600, `${c.protocol.slug}: step of ${trim.length} chars`);
      assert.match(trim, /Cost:/, `${c.protocol.slug}: step lacks a cost`);
      assert.match(trim, /Time:/, `${c.protocol.slug}: step lacks a time`);
    }
  }
});

test('the chain named in the plan is the protocol\'s own first chain', () => {
  const p = proto({ slug: 'x', chains: ['Solana', 'Ethereum'], category: 'Dexs' });
  const steps = farmSteps(p, 100, false);
  assert.match(steps[1]!, /Solana wallet|Phantom/);
  assert.match(steps[2]!, /on Solana/);
  assert.match(steps[2]!, /Ethereum/, 'extra chains are named as an alternative');
});

test('the standing step separates watchlist, above-floor off-list and early rows', () => {
  const big = farmSteps(proto({ slug: 'w', tvl_usd: 500_000_000 }), 100, true);
  const off = farmSteps(proto({ slug: 'o', tvl_usd: 320_000_000 }), 100, false, 50_000_000);
  const small = farmSteps(proto({ slug: 'e', tvl_usd: 8_000_000 }), 100, false, 50_000_000);
  assert.match(big[5]!, /on the snapshot's watchlist/);
  assert.match(off[5]!, /off its watchlist/);
  assert.doesNotMatch(off[5]!, /below/, 'an above-floor off-watchlist row must not read as below the floor');
  assert.match(small[5]!, /below the snapshot's \$50M floor/);
  assert.match(small[5]!, /early-signal/);
});

test('plans verify first and never promise a reward', () => {
  const steps = farmSteps(proto({ slug: 'v', tvl_usd: 100_000_000 }), 100, true);
  assert.match(steps[0]!, /[Vv]erify|check/i);
  assert.match(steps[0]!, /records no token/);
  assert.doesNotMatch(steps.join(' '), /flagship|counts too|guaranteed reward/);
});
