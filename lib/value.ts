// The valuation model: an implied launch value for every screened pre-token candidate, derived only
// from the snapshot's own figures — never a hardcoded list of names.
//
//   implied_usd = tvl_usd x peer_ratio x growth_mult x maturity_mult      (rounded, floored at $1)
//
//   peer_ratio    the median mcap/TVL multiple of recorded-token protocols in the same category,
//                 each peer's ratio winsorised to the peer set's own 5th/95th percentile so one
//                 outlier cannot dominate, then shrunk toward the global median by four
//                 pseudo-observations; a category with no recorded peer takes the global median.
//   baseline_usd  tvl_usd x peer_ratio, before growth and age tilt it: the reproducible baseline
//                 the detail view quotes beside the diagnostic below.
//   growth_mult   1 + clamp(change_7d, -75, 150)/100 x 0.40: one week's move is a momentum tilt in
//                 [0.70, 1.60], never the driver; unreported change is neutral.
//   maturity_mult 0.80 + 0.40 x min(age, 1460d)/1460: a protocol that has run longer with no token
//                 is worth more, in [0.80, 1.20]; an unreported age takes the candidate median.
//
// The growth-and-age peer diagnostic: candidates are bucketed by growth band x age band, and each
// cohort's median implied-per-TVl is applied back to the protocol's own TVL. That is a second,
// peer-derived estimate the dashboard shows next to the model value — the "reproducible baseline
// versus growth-and-age peer diagnostic" the entry reports.

import type { Snapshot, SnapshotProtocol } from './snapshot.ts';
import { ageDays } from './snapshot.ts';
import type { ScreenedProtocol } from './screen.ts';

/** The model's constants: stated on the dashboard and changeable in one place. */
export interface ModelConstants {
  /** Momentum: 7-day TVL change clamped to this band, weighted this much. */
  growth_floor_pct: number;
  growth_cap_pct: number;
  growth_weight: number;
  /** Maturity: multiplier range and the age that earns the top of it. */
  maturity_floor: number;
  maturity_range: number;
  maturity_full_days: number;
  /** Peer multiples: pseudo-count shrinking each category median toward the global one. */
  peer_shrink_k: number;
  /** The implied value's hard ceiling, far under the gate's $100e12 cap. */
  implied_max_usd: number;
}

export const MODEL: ModelConstants = {
  growth_floor_pct: -75,
  growth_cap_pct: 150,
  growth_weight: 0.4,
  maturity_floor: 0.8,
  maturity_range: 0.4,
  maturity_full_days: 1460,
  peer_shrink_k: 4,
  implied_max_usd: 90_000_000_000_000,
};

export const MODEL_VERSION = 'radar-2 peer-multiple';

/** A value halfway up a sorted list (lower median for even counts). */
export function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.floor((sorted.length - 1) / 2)]!;
}

/** The p-th percentile (0..100) of values, by nearest-rank on the sorted copy; empty → fallback. */
export function percentile(values: number[], p: number, fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

/** The mcap/TVL peer market pays for each recorded-token protocol in `category`. */
export interface PeerTable {
  /** Winsor bounds applied to every raw peer ratio before medians are taken. */
  winsor_lo: number;
  winsor_hi: number;
  /** The global peer ratio: median of winsorised ratios across all recorded-token peers. */
  global_ratio: number;
  /** category → {peer count, winsorised median ratio, effective ratio after shrinkage}. */
  by_category: Map<string, { peers: number; median_ratio: number; effective_ratio: number }>;
  /** The ratios for a category absent from the table (global). */
  ratioFor(category: string | null): { ratio: number; median: number; peers: number; source: 'category' | 'global' };
}

/** Build the peer-multiple table from recorded-token protocols that carry both mcap and TVL. */
export function buildPeerTable(snapshot: Snapshot, model: ModelConstants = MODEL): PeerTable {
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0);
  const raw = peers.map((p) => p.mcap_usd! / p.tvl_usd);
  let lo = percentile(raw, 5, 0.001);
  let hi = percentile(raw, 95, 10);
  if (!(lo > 0)) lo = Math.min(...raw.filter((r) => r > 0), 0.001) || 0.001;
  if (!(hi > lo)) hi = lo * 100;
  const clip = (r: number): number => Math.min(hi, Math.max(lo, r));
  const byCat = new Map<string, number[]>();
  const winsorised: number[] = [];
  for (const p of peers) {
    const r = clip(p.mcap_usd! / p.tvl_usd);
    winsorised.push(r);
    const key = p.category ?? '';
    const list = byCat.get(key) ?? [];
    list.push(r);
    byCat.set(key, list);
  }
  const globalRatio = median([...winsorised].sort((a, b) => a - b));
  const table = new Map<string, { peers: number; median_ratio: number; effective_ratio: number }>();
  for (const [cat, list] of byCat) {
    const med = median([...list].sort((a, b) => a - b));
    const blended = (list.length * med + model.peer_shrink_k * globalRatio) / (list.length + model.peer_shrink_k);
    table.set(cat, { peers: list.length, median_ratio: med, effective_ratio: clip(blended) });
  }
  return {
    winsor_lo: lo,
    winsor_hi: hi,
    global_ratio: globalRatio,
    by_category: table,
    ratioFor(category: string | null) {
      const hit = category !== null ? table.get(category) : undefined;
      if (hit === undefined) return { ratio: globalRatio, median: globalRatio, peers: 0, source: 'global' };
      return { ratio: hit.effective_ratio, median: hit.median_ratio, peers: hit.peers, source: 'category' };
    },
  };
}

/** Growth band of a 7-day TVL change, for the peer diagnostic's cohort key. */
export function growthBand(change7d: number | null): string {
  if (change7d === null) return 'unreported';
  if (change7d <= -10) return 'contracting';
  if (change7d <= 2) return 'steady';
  if (change7d <= 15) return 'growing';
  return 'surging';
}

/** Age band in days, for the peer diagnostic's cohort key. */
export function ageBand(days: number): string {
  if (days < 90) return 'new';
  if (days < 365) return 'young';
  if (days < 730) return 'established';
  return 'veteran';
}

/** Everything the valuation needs precomputed once, deterministically. */
export interface ValueContext {
  peers: PeerTable;
  /** Median age of candidates with a listing date: the imputed age for records without one. */
  imputed_age_days: number;
  as_of: string;
}

export function buildValueContext(snapshot: Snapshot, candidates: ScreenedProtocol[], model: ModelConstants = MODEL): ValueContext {
  const ages = candidates
    .map((c) => ageDays(snapshot.as_of, c.protocol.listed_at))
    .filter((a): a is number => a !== null)
    .sort((a, b) => a - b);
  return { peers: buildPeerTable(snapshot, model), imputed_age_days: median(ages), as_of: snapshot.as_of };
}

/** One protocol's valuation, with every factor exposed for the board row and the detail view. */
export interface Valuation {
  implied_value_usd: number;
  baseline_usd: number;
  peer_ratio: number;
  /** The category's own winsorised median before shrinkage (equals peer_ratio's global median on a global fallback). */
  peer_median: number;
  peer_count: number;
  peer_source: 'category' | 'global';
  growth_mult: number;
  maturity_mult: number;
  age_days: number | null;
  effective_age_days: number;
  growth_band: string;
  age_band: string;
}

export function valueOf(p: SnapshotProtocol, ctx: ValueContext, model: ModelConstants = MODEL): Valuation {
  const peer = ctx.peers.ratioFor(p.category);
  const age = ageDays(ctx.as_of, p.listed_at);
  const effectiveAge = age ?? Math.round(ctx.imputed_age_days);
  const change = p.change_7d ?? 0;
  const clampedChange = Math.min(model.growth_cap_pct, Math.max(model.growth_floor_pct, change));
  // Factors are rounded to the four decimals the payload stores *before* pricing, so the factors
  // shown in the detail equation and reused by the scenarios reproduce implied exactly.
  const growthMult = round4(1 + (clampedChange / 100) * model.growth_weight);
  const maturityMult = round4(model.maturity_floor + (Math.min(Math.max(effectiveAge, 0), model.maturity_full_days) / model.maturity_full_days) * model.maturity_range);
  const peerRatio = round4(peer.ratio);
  const baseline = Math.max(1, Math.round(p.tvl_usd * peerRatio));
  const implied = Math.max(1, Math.min(model.implied_max_usd, Math.round(p.tvl_usd * peerRatio * growthMult * maturityMult)));
  return {
    implied_value_usd: implied,
    baseline_usd: baseline,
    peer_ratio: peerRatio,
    peer_median: round4(peer.median),
    peer_count: peer.peers,
    peer_source: peer.source,
    growth_mult: growthMult,
    maturity_mult: maturityMult,
    age_days: age,
    effective_age_days: effectiveAge,
    growth_band: growthBand(p.change_7d),
    age_band: ageBand(effectiveAge),
  };
}

/** A growth x age cohort of candidates, with the median implied multiple it teaches. */
export interface CohortStat {
  key: string;
  growth_band: string;
  age_band: string;
  members: number;
  median_ratio: number;
}

/** One row's diagnostic: what its growth-and-age cohort's median multiple makes it worth. */
export interface PeerDiagnostic {
  cohort_key: string;
  cohort_size: number;
  cohort_median_ratio: number;
  diagnostic_usd: number;
  /** implied / diagnostic - 1: how far the model value stands from the cohort's lesson. */
  delta: number;
  basis: 'cohort' | 'growth' | 'age' | 'global';
}

export interface Diagnostics {
  cohorts: CohortStat[];
  /** cohort key → stat; growth-band and age-band marginals as fallback keys. */
  by_key: Map<string, CohortStat>;
  by_growth: Map<string, CohortStat>;
  by_age: Map<string, CohortStat>;
  global_median_ratio: number;
  min_cohort: number;
}

/** Build the cohort table over the valued candidates; min_cohort governs the fallback ladder. */
export function buildDiagnostics(valued: { p: SnapshotProtocol; v: Valuation }[], minCohort = 3): Diagnostics {
  interface Acc {
    growth: string;
    age: string;
    ratios: number[];
  }
  const acc = new Map<string, Acc>();
  const byG = new Map<string, number[]>();
  const byA = new Map<string, number[]>();
  const all: number[] = [];
  for (const { p, v } of valued) {
    const ratio = v.implied_value_usd / p.tvl_usd;
    const key = `${v.growth_band}|${v.age_band}`;
    const a = acc.get(key) ?? { growth: v.growth_band, age: v.age_band, ratios: [] };
    a.ratios.push(ratio);
    acc.set(key, a);
    (byG.get(v.growth_band) ?? byG.set(v.growth_band, []).get(v.growth_band)!).push(ratio);
    (byA.get(v.age_band) ?? byA.set(v.age_band, []).get(v.age_band)!).push(ratio);
    all.push(ratio);
  }
  const stat = (key: string, growth: string, age: string, ratios: number[]): CohortStat => ({
    key,
    growth_band: growth,
    age_band: age,
    members: ratios.length,
    median_ratio: median([...ratios].sort((x, y) => x - y)),
  });
  const byKey = new Map<string, CohortStat>();
  const cohorts: CohortStat[] = [];
  for (const [key, a] of acc) {
    const s = stat(key, a.growth, a.age, a.ratios);
    byKey.set(key, s);
    cohorts.push(s);
  }
  const byGrowth = new Map<string, CohortStat>();
  for (const [g, ratios] of byG) byGrowth.set(g, stat(g, g, '*', ratios));
  const byAge = new Map<string, CohortStat>();
  for (const [a, ratios] of byA) byAge.set(a, stat(a, '*', a, ratios));
  cohorts.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    cohorts,
    by_key: byKey,
    by_growth: byGrowth,
    by_age: byAge,
    global_median_ratio: median([...all].sort((x, y) => x - y)),
    min_cohort: minCohort,
  };
}

/** The peer diagnostic for one valued candidate: cohort median multiple applied to its own TVL. */
export function diagnose(p: SnapshotProtocol, v: Valuation, diag: Diagnostics): PeerDiagnostic {
  const key = `${v.growth_band}|${v.age_band}`;
  const cohort = diag.by_key.get(key);
  if (cohort !== undefined && cohort.members >= diag.min_cohort) {
    return {
      cohort_key: key,
      cohort_size: cohort.members,
      cohort_median_ratio: round4(cohort.median_ratio),
      diagnostic_usd: Math.max(1, Math.round(p.tvl_usd * cohort.median_ratio)),
      delta: round4(v.implied_value_usd / Math.max(1, p.tvl_usd * cohort.median_ratio) - 1),
      basis: 'cohort',
    };
  }
  // A band is accepted only when it holds real peers besides the candidate — the candidate is
  // always a member of its own bands, so a one-member band would diagnose a row against itself.
  const g = diag.by_growth.get(v.growth_band);
  if (g !== undefined && g.members > 1) {
    return {
      cohort_key: `${v.growth_band}|*`,
      cohort_size: g.members,
      cohort_median_ratio: round4(g.median_ratio),
      diagnostic_usd: Math.max(1, Math.round(p.tvl_usd * g.median_ratio)),
      delta: round4(v.implied_value_usd / Math.max(1, p.tvl_usd * g.median_ratio) - 1),
      basis: 'growth',
    };
  }
  const a = diag.by_age.get(v.age_band);
  if (a !== undefined && a.members > 1) {
    return {
      cohort_key: `*|${v.age_band}`,
      cohort_size: a.members,
      cohort_median_ratio: round4(a.median_ratio),
      diagnostic_usd: Math.max(1, Math.round(p.tvl_usd * a.median_ratio)),
      delta: round4(v.implied_value_usd / Math.max(1, p.tvl_usd * a.median_ratio) - 1),
      basis: 'age',
    };
  }
  return {
    cohort_key: '*|*',
    cohort_size: 0,
    cohort_median_ratio: round4(diag.global_median_ratio),
    diagnostic_usd: Math.max(1, Math.round(p.tvl_usd * diag.global_median_ratio)),
    delta: round4(v.implied_value_usd / Math.max(1, p.tvl_usd * diag.global_median_ratio) - 1),
    basis: 'global',
  };
}

export function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}
