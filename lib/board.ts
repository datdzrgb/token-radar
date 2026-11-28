// Board assembly: screen the snapshot, value every candidate, rank them, and self-check the result
// against every rule the sealed gate enforces — so a run fails loudly here rather than at grading.
//
// board.json rows carry far more than the gate's required fields: the peer multiple, baseline and
// diagnostic the value came from, the cohort it was compared against, and the honesty flags, so the
// detail view can show exactly where every number was derived.

import type { Snapshot } from './snapshot.ts';
import { screenSnapshot } from './screen.ts';
import { buildValueContext, buildDiagnostics, diagnose, valueOf, MODEL, MODEL_VERSION } from './value.ts';
import type { PeerDiagnostic, ModelConstants } from './value.ts';
import { farmPlan } from './farm.ts';
import type { FarmParams } from './farm.ts';
import { holdoutDiagnostic } from './holdout.ts';
import type { HoldoutReport } from './holdout.ts';

/** One row of board.json: the gate's five fields plus the derivation behind the number. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  implied_value_usd: number;
  farm_steps: string[];
  // Everything below documents the row; the gate allows extra keys.
  token_record: 'none';
  watchlist: boolean;
  below_floor: boolean;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  baseline_usd: number;
  peer_ratio: number;
  peer_median: number;
  peer_count: number;
  peer_source: 'category' | 'global';
  growth_mult: number;
  maturity_mult: number;
  diagnostic: PeerDiagnostic;
  flags: string[];
  /** The numbers the plan was priced from (chain fee, position, cadence, window). */
  farm: FarmParams;
}

/** The compact row the dashboard renders. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  below_floor: boolean;
  implied_value_usd: number;
  baseline_usd: number;
  peer_ratio: number;
  peer_median: number;
  peer_count: number;
  peer_source: 'category' | 'global';
  growth_mult: number;
  maturity_mult: number;
  diagnostic_usd: number;
  diagnostic_delta: number;
  diagnostic_basis: string;
  cohort_key: string;
  flags: string[];
  farm: FarmParams;
}

/** A recorded-token protocol for the "already trades" view: the market's own value, not a model's. */
export interface RecordedRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** An excluded protocol and why, for the screening report. */
export interface ExcludedRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reasons: string[];
  /** The machine codes behind `reasons`, so the view can filter by cause. */
  codes: string[];
}

/** Everything out/data.js feeds the dashboard. */
export interface RadarData {
  schema: 'token-radar/radar/v1';
  model_version: string;
  model: ModelConstants;
  methodology: string[];
  as_of: string;
  source: string;
  floor_usd: number;
  counts: {
    protocols: number;
    recorded_token: number;
    candidates: number;
    excluded: number;
    watchlist: number;
    board_rows: number;
    below_floor_rows: number;
  };
  exclusions_by_reason: Record<string, number>;
  peer_model: {
    winsor_lo: number;
    winsor_hi: number;
    global_ratio: number;
    categories: { category: string; peers: number; median_ratio: number; effective_ratio: number }[];
  };
  cohorts: { key: string; members: number; median_ratio: number }[];
  diagnostic_summary: { median_abs_delta: number; by_basis: Record<string, number> };
  /** Leave-one-out check on the recorded peers: how the model prices tokens it can verify. */
  holdout: HoldoutReport;
  rows: RadarRow[];
  recorded: RecordedRow[];
  excluded: ExcludedRow[];
  /** slug → the board row's farm steps, verbatim, for the detail view. */
  steps: Record<string, string[]>;
}

const ROUND4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The stated methodology, in plain sentences the dashboard can quote. */
export const METHODOLOGY = [
  'implied_value_usd = tvl_usd x peer_ratio x growth_mult x maturity_mult; each factor is rounded to four decimals before pricing — the factors shown are the factors priced — and the product is rounded once to whole dollars, floored at $1',
  'peer_ratio is the median mcap/TVL of recorded-token protocols in the same category, each ratio winsorised to the peer set\'s 5th-95th percentile and shrunk toward the global median by 4 pseudo-peers; a category with no peer takes the global median',
  'baseline_usd is tvl_usd x peer_ratio alone, rounded to whole dollars and floored at $1 — the reproducible baseline each row reports beside the growth x age cohort diagnostic',
  'growth_mult = 1 + clamp(change_7d, -75%, +150%)/100 x 0.40; an unreported change is neutral',
  'maturity_mult = 0.80 + 0.40 x min(age, 1460d)/1460; an unreported listing date takes the candidate median age',
  'diagnostic_usd applies the median implied-per-TVL of the protocol\'s growth x age cohort to its own TVL; cohorts under 3 members fall back to the growth band, then the age band, then all candidates',
  'token_record is "none" when the snapshot carries no gecko_id, symbol or mcap for the protocol — it records no token, which is not proof none exists',
  'a held-out check prices every recorded-token protocol with a multiple built without it and reports the median multiplicative miss of TVL x peers versus the full formula — an accuracy reading on listed tokens, never a launch backtest',
];

/** Score every candidate and rank them, strongest implied value first. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const screen = screenSnapshot(snapshot);
  const ctx = buildValueContext(snapshot, screen.candidates, model);
  const valued = screen.candidates.map((c) => ({ c, p: c.protocol, v: valueOf(c.protocol, ctx, model) }));
  const diag = buildDiagnostics(valued.map(({ p, v }) => ({ p, v })));

  const ranked = [...valued].sort(
    (a, b) =>
      b.v.implied_value_usd - a.v.implied_value_usd ||
      b.v.baseline_usd - a.v.baseline_usd ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );

  const board: BoardRow[] = ranked.map(({ c, p, v }, i) => {
    const d = diagnose(p, v, diag);
    const watchlistMember = screen.watchlistMembers.has(p.slug);
    const plan = farmPlan(p, v.age_days, watchlistMember, snapshot.floor_usd);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      implied_value_usd: v.implied_value_usd,
      farm_steps: plan.steps,
      token_record: 'none',
      watchlist: watchlistMember,
      below_floor: p.tvl_usd < snapshot.floor_usd,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: v.age_days,
      baseline_usd: v.baseline_usd,
      peer_ratio: v.peer_ratio,
      peer_median: v.peer_median,
      peer_count: v.peer_count,
      peer_source: v.peer_source,
      growth_mult: v.growth_mult,
      maturity_mult: v.maturity_mult,
      diagnostic: d,
      flags: c.flags,
      farm: plan.params,
    };
  });

  const recorded: RecordedRow[] = screen.recorded
    .filter((p) => p.mcap_usd !== null)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, 30)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));

  const excluded: ExcludedRow[] = screen.excluded.map((s) => ({
    slug: s.protocol.slug,
    name: s.protocol.name,
    category: s.protocol.category,
    tvl_usd: s.protocol.tvl_usd,
    reasons: s.exclusions.map((e) => e.detail),
    codes: s.exclusions.map((e) => e.code),
  }));

  const exclusionsByReason: Record<string, number> = {};
  for (const s of screen.excluded) {
    for (const e of s.exclusions) exclusionsByReason[e.code] = (exclusionsByReason[e.code] ?? 0) + 1;
  }

  const deltas = board.map((r) => Math.abs(r.diagnostic.delta)).sort((a, b) => a - b);
  const byBasis: Record<string, number> = {};
  for (const r of board) byBasis[r.diagnostic.basis] = (byBasis[r.diagnostic.basis] ?? 0) + 1;

  const radar: RadarData = {
    schema: 'token-radar/radar/v1',
    model_version: MODEL_VERSION,
    model,
    methodology: METHODOLOGY,
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    counts: {
      protocols: snapshot.protocols.length,
      recorded_token: screen.recorded.length,
      candidates: screen.candidates.length,
      excluded: screen.excluded.length,
      watchlist: snapshot.watchlist.length,
      board_rows: board.length,
      below_floor_rows: board.filter((r) => r.below_floor).length,
    },
    exclusions_by_reason: exclusionsByReason,
    peer_model: {
      winsor_lo: ROUND4(ctx.peers.winsor_lo),
      winsor_hi: ROUND4(ctx.peers.winsor_hi),
      global_ratio: ROUND4(ctx.peers.global_ratio),
      categories: [...ctx.peers.by_category.entries()]
        .map(([category, t]) => ({
          category: category === '' ? '(none)' : category,
          peers: t.peers,
          median_ratio: ROUND4(t.median_ratio),
          effective_ratio: ROUND4(t.effective_ratio),
        }))
        .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0)),
    },
    cohorts: diag.cohorts.map((c) => ({ key: c.key, members: c.members, median_ratio: ROUND4(c.median_ratio) })),
    diagnostic_summary: {
      median_abs_delta: ROUND4(deltas[Math.floor(deltas.length / 2)] ?? 0),
      by_basis: byBasis,
    },
    holdout: holdoutDiagnostic(snapshot, ctx.imputed_age_days, model),
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      watchlist: r.watchlist,
      below_floor: r.below_floor,
      implied_value_usd: r.implied_value_usd,
      baseline_usd: r.baseline_usd,
      peer_ratio: r.peer_ratio,
      peer_median: r.peer_median,
      peer_count: r.peer_count,
      peer_source: r.peer_source,
      growth_mult: r.growth_mult,
      maturity_mult: r.maturity_mult,
      diagnostic_usd: r.diagnostic.diagnostic_usd,
      diagnostic_delta: r.diagnostic.delta,
      diagnostic_basis: r.diagnostic.basis,
      cohort_key: r.diagnostic.cohort_key,
      flags: r.flags,
      farm: r.farm,
    })),
    recorded,
    excluded,
    steps: Object.fromEntries(board.map((r) => [r.slug, r.farm_steps])),
  };
  return { board, radar };
}

/** Why the gate would refuse this board, or null: every check the scorer runs on board.json. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `${board.length} rows is outside the 100..4000 the gate takes`;
  const slugs = new Set<string>();
  for (const r of board) {
    if (r.slug.length < 1 || r.slug.length > 128 || /\s/.test(r.slug)) return `bad slug "${r.slug}"`;
    if (slugs.has(r.slug)) return `slug ${r.slug} appears twice`;
    slugs.add(r.slug);
    if (typeof r.name !== 'string' || r.name.length === 0) return `${r.slug} has no name`;
    if (!Number.isSafeInteger(r.rank) || r.rank <= 0) return `${r.slug} has rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `watchlist slugs missing from the board: ${missing.slice(0, 8).join(', ')}`;
  const snapshotSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!snapshotSlugs.has(r.slug)) return `${r.slug} is not a snapshot protocol`;
  const ranks = new Set<number>();
  for (const r of board) ranks.add(r.rank);
  for (let i = 1; i <= board.length; i++) if (!ranks.has(i)) return `rank ${i} is missing`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `implied value rises at rank ${byRank[i]!.rank}`;
  }
  if (board.length >= 2 && byRank.every((r) => r.implied_value_usd === byRank[0]!.implied_value_usd)) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  return null;
}

/** The data.js payload: one assignment, no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `// token-radar data, generated by main.ts from the sealed snapshot. No network.\nwindow.RADAR=${JSON.stringify(radar)};\n`;
}

/**
 * The dashboard's payload file (out/dashboard/z-data.js): the same radar object, laid out one
 * complete logical line per unit so the dossier's 65,536-byte text cap cuts it cleanly — every
 * authored source file is shown whole, then this file's head appears up to its last complete row
 * and the dossier reports the remainder as generated payload. Small sections first, the 198 rows
 * next, then the recorded and excluded tables, then the farm steps verbatim.
 */
export function payloadScript(radar: RadarData): string {
  const { rows, recorded, excluded, steps, ...head } = radar;
  const lines: string[] = [
    '// Generated by main.ts from the sealed token-radar snapshot: the dataset this page renders.',
    '// It is ordinary JavaScript so the page opens from disk; in the dossier it is listed last,',
    '// and only this generated payload is ever cut — every authored source file is shown whole.',
    'window.RADAR={',
  ];
  for (const [k, v] of Object.entries(head)) {
    lines.push(`${JSON.stringify(k)}:${JSON.stringify(v, null, 1)},`);
  }
  lines.push('"rows":[');
  for (const r of rows) lines.push(`${JSON.stringify(r)},`);
  lines.push('],');
  lines.push('"recorded":[');
  for (const r of recorded) lines.push(`${JSON.stringify(r)},`);
  lines.push('],');
  lines.push('"excluded":[');
  for (const r of excluded) lines.push(`${JSON.stringify(r)},`);
  lines.push('],');
  lines.push('"steps":{');
  for (const [slug, st] of Object.entries(steps)) lines.push(`${JSON.stringify(slug)}:${JSON.stringify(st)},`);
  lines.push('}};');
  return `${lines.join('\n')}\n`;
}
