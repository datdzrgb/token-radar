// The held-out peer diagnostic: for every recorded-token protocol, pretend it were still a
// candidate — rebuild the peer multiple without it and ask how far tvl × multiple (and the
// full formula) would have landed from the market cap it actually trades at.
//
// Leave-one-out is the honest construction: a peer's own mcap never touches the winsor
// bounds, the category median, the global median or the shrinkage that price it. The metric
// is the multiplicative miss, exp(|ln(prediction / actual)|), so ×2.4 means "typically off
// by a factor of 2.4" — mcap/TVL multiples spread wide, and this says how wide honestly.
// It prices tokens that already trade; it is not a launch backtest and never claims to be.

import type { Snapshot, SnapshotProtocol } from './snapshot.ts';
import { ageDays } from './snapshot.ts';
import { median, percentile, round4, MODEL } from './value.ts';
import type { ModelConstants } from './value.ts';

/** What the held-out run reports. Errors are multiplicative factors (1.0 would be perfect). */
export interface HoldoutReport {
  /** Recorded-token protocols scored (mcap and TVL both reported). */
  peers: number;
  /** Median miss of tvl × peer multiple alone. */
  median_err_baseline: number;
  /** Median miss of the full implied formula. */
  median_err_full: number;
  /** Share of peers priced within a 2x miss, baseline then full. */
  within2_baseline: number;
  within2_full: number;
  /** Which formula missed less. */
  better: 'baseline' | 'full' | 'tie';
  /** The honest one-line verdict, generated from the numbers. */
  note: string;
}

const miss = (pred: number, actual: number): number => Math.exp(Math.abs(Math.log(pred / actual)));

/** The winsor bounds and global median the peer table would hold without element `skip`. */
function looTable(
  others: { ratio: number; category: string }[],
  model: ModelConstants,
): { lo: number; hi: number; globalRatio: number; byCat: Map<string, number[]> } {
  const raw = others.map((o) => o.ratio);
  let lo = percentile(raw, 5, 0.001);
  let hi = percentile(raw, 95, 10);
  if (!(lo > 0)) lo = 0.001;
  if (!(hi > lo)) hi = lo * 100;
  const clip = (r: number): number => Math.min(hi, Math.max(lo, r));
  const byCat = new Map<string, number[]>();
  const winsorised: number[] = [];
  for (const o of others) {
    const w = clip(o.ratio);
    winsorised.push(w);
    const list = byCat.get(o.category) ?? [];
    list.push(w);
    byCat.set(o.category, list);
  }
  return { lo, hi, globalRatio: median([...winsorised].sort((a, b) => a - b)), byCat };
}

/** The effective multiple the model would hand a protocol in `category`, built without it. */
function looRatio(category: string, t: ReturnType<typeof looTable>, model: ModelConstants): number {
  const clip = (r: number): number => Math.min(t.hi, Math.max(t.lo, r));
  const list = t.byCat.get(category);
  if (list === undefined || list.length === 0) return t.globalRatio;
  const med = median([...list].sort((a, b) => a - b));
  return clip((list.length * med + model.peer_shrink_k * t.globalRatio) / (list.length + model.peer_shrink_k));
}

/**
 * Score every recorded-token peer against a multiple built without it.
 * `imputedAgeDays` is the same candidate-median age the model uses for unreported listings,
 * so a recorded peer missing listed_at is treated exactly as a candidate would be.
 */
export function holdoutDiagnostic(snapshot: Snapshot, imputedAgeDays: number, model: ModelConstants = MODEL): HoldoutReport {
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const rows = peers.map((p) => ({ ratio: p.mcap_usd! / p.tvl_usd, category: p.category ?? '' }));

  const errB: number[] = [];
  const errF: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const p = peers[i]!;
    // Everything below is computed only from the other peers — the target's mcap is never read.
    const t = looTable([...rows.slice(0, i), ...rows.slice(i + 1)], model);
    // Factors carry the same four-decimal quantization the live formula stores and prices with,
    // and the predictions take its whole-dollar rounding and bounds: this is the full formula
    // the board ships, scored held-out — not a smoother unrounded variant of it.
    const ratio = round4(looRatio(p.category ?? '', t, model));
    const age = ageDays(snapshot.as_of, p.listed_at) ?? imputedAgeDays;
    const change = Math.min(model.growth_cap_pct, Math.max(model.growth_floor_pct, p.change_7d ?? 0));
    const growthMult = round4(1 + (change / 100) * model.growth_weight);
    const maturityMult = round4(
      model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_full_days) / model.maturity_full_days) * model.maturity_range,
    );
    errB.push(miss(Math.max(1, Math.round(p.tvl_usd * ratio)), p.mcap_usd!));
    errF.push(miss(Math.max(1, Math.min(model.implied_max_usd, Math.round(p.tvl_usd * ratio * growthMult * maturityMult))), p.mcap_usd!));
  }

  const med = (xs: number[]): number => Math.round(median([...xs].sort((a, b) => a - b)) * 100) / 100;
  const within = (xs: number[]): number => Math.round((xs.filter((x) => x <= 2).length / Math.max(1, xs.length)) * 100) / 100;
  const mb = med(errB);
  const mf = med(errF);
  const better = mf < mb ? 'full' : mb < mf ? 'baseline' : 'tie';
  const note =
    better === 'full'
      ? `the full formula missed less (${mf}x vs ${mb}x median) — the growth and maturity tilts price listed tokens a little better than TVL x peers alone`
      : better === 'baseline'
        ? `the baseline missed less (${mb}x vs ${mf}x median) — the growth and maturity tilts, meant for pre-token candidates, price listed tokens worse; the board keeps them as ranking signals, not as a market claim`
        : `both formulas missed equally (${mb}x median) — the tilts neither help nor hurt on listed tokens`;
  return {
    peers: peers.length,
    median_err_baseline: mb,
    median_err_full: mf,
    within2_baseline: within(errB),
    within2_full: within(errF),
    better,
    note: `${note}; typical misses of a few times over are normal for mcap/TVL models — this prices records, it does not predict launches`,
  };
}
