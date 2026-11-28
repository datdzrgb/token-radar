// Screening: which snapshot protocols are pre-token candidates the radar may rank, which record a
// token already, and which the exclusions set aside — with the reason kept for every one of them.
//
// The rules mirror the house's watchlist definition (input/README.md) so every watchlist slug is a
// candidate, then keep going below the floor: the list is a floor, never a ceiling. One gap is
// documented honestly: the watchlist also excludes protocols DefiLlama marks with parentProtocol,
// a field this sealed file does not carry, so the screen applies every rule it can from the ten
// fields present and flags token-family siblings by name instead.
//
// Language is kept precise: a protocol here "records no token" in this snapshot — never "has none".

import type { Snapshot, SnapshotProtocol } from './snapshot.ts';

/** A name ending in a release marker is a versioned pool of another protocol (the house's own regex). */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word naming a wrapped or staked product, in any case. */
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;

/** Products issued under a centralised exchange's own brand are that exchange's token story. */
const EXCHANGE_BRAND = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

/** Categories the watchlist rule leaves out: wrapped, staked or bridged products, and exchanges. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Names that read like fiat-pegged assets: a caveat for the detail view, never an exclusion. */
const PEGGED_NAME = /^(usd|usdc|usdt|usdd|usde|usds|dai|frax|eurc|pyusd|gyen|usdx|usdt0)\b/i;

/** Whether the snapshot records a token for this protocol: any of the three token fields filled in. */
export function recordsToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
}

/** A name normalised to words: lowercased, punctuation to spaces, squeezed. */
export function normalizedName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** One machine-readable reason a protocol is kept off the candidate board. */
export interface Exclusion {
  code:
    | 'versioned_name'
    | 'wrapped_or_staked_name'
    | 'exchange_brand'
    | 'excluded_category'
    | 'token_family';
  detail: string;
}

/** The screening verdict for a protocol whose record carries no token. */
export interface ScreenedProtocol {
  protocol: SnapshotProtocol;
  /** Candidate for the ranked board, or set aside with reasons. */
  status: 'candidate' | 'excluded';
  exclusions: Exclusion[];
  /** Honesty flags shown on the detail view: caveats, never unsupported certainty. */
  flags: string[];
}

/**
 * Screen one no-token protocol. `tokenFamily` is the recorded-token protocol its normalised name
 * extends or equals, when there is one (e.g. a sibling product line of a token that already trades).
 */
export function screenNoToken(p: SnapshotProtocol, tokenFamily: SnapshotProtocol | null): ScreenedProtocol {
  const exclusions: Exclusion[] = [];
  const flags: string[] = [];
  if (VERSIONED_NAME.test(p.name)) {
    exclusions.push({
      code: 'versioned_name',
      detail: `name "${p.name}" ends in a version marker: a release of another protocol, not a fresh launch`,
    });
  }
  if (WRAPPED_NAME.test(p.name)) {
    exclusions.push({
      code: 'wrapped_or_staked_name',
      detail: `name "${p.name}" carries a wrapped, staked or staking word: a product of an asset that trades`,
    });
  }
  if (EXCHANGE_BRAND.test(p.name)) {
    exclusions.push({
      code: 'exchange_brand',
      detail: `name "${p.name}" begins with a centralised exchange's brand`,
    });
  }
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    exclusions.push({
      code: 'excluded_category',
      detail: `category "${p.category}" is a wrapped, staked or bridged product class`,
    });
  }
  if (tokenFamily !== null) {
    exclusions.push({
      code: 'token_family',
      detail: `name sits inside the "${tokenFamily.name}" line, which already records a token`,
    });
  }
  if (PEGGED_NAME.test(p.name)) {
    flags.push('name resembles a fiat-pegged asset; its record still carries no token, so it is ranked with a caveat');
  }
  if (p.listed_at === null) flags.push('DefiLlama reports no listing date; its age is imputed from the candidate median');
  if (p.change_7d === null) flags.push('DefiLlama reports no 7-day TVL change; the momentum term is neutral');
  if (p.chains.length === 0) flags.push('DefiLlama names no chains for this record');
  return { protocol: p, status: exclusions.length === 0 ? 'candidate' : 'excluded', exclusions, flags };
}

/** The whole snapshot screened into three honest buckets. */
export interface Screening {
  /** No-token protocols that pass every rule: the board's pool. */
  candidates: ScreenedProtocol[];
  /** Protocols whose record carries a token already: the market's own values, kept apart. */
  recorded: SnapshotProtocol[];
  /** No-token protocols set aside, each with its reasons. */
  excluded: ScreenedProtocol[];
  /** Candidate slugs that are on the house watchlist. */
  watchlistMembers: Set<string>;
}

/**
 * Screen the whole snapshot. Token-family detection: a no-token protocol whose normalised name
 * equals a recorded-token protocol's, or begins with it plus a word boundary, is treated as that
 * line's sibling product and excluded.
 */
export function screenSnapshot(snapshot: Snapshot): Screening {
  const recorded = snapshot.protocols.filter(recordsToken);
  const familyIndex = new Map<string, SnapshotProtocol>();
  const familyPrefixes: { norm: string; p: SnapshotProtocol }[] = [];
  for (const p of recorded) {
    const norm = normalizedName(p.name);
    if (norm.length >= 3) {
      if (!familyIndex.has(norm)) familyIndex.set(norm, p);
      familyPrefixes.push({ norm, p });
    }
  }
  const findFamily = (p: SnapshotProtocol): SnapshotProtocol | null => {
    const norm = normalizedName(p.name);
    const exact = familyIndex.get(norm);
    if (exact !== undefined) return exact;
    for (const f of familyPrefixes) {
      if (norm.startsWith(`${f.norm} `)) return f.p;
    }
    return null;
  };

  const candidates: ScreenedProtocol[] = [];
  const excluded: ScreenedProtocol[] = [];
  const watchlistMembers = new Set<string>();
  const onWatchlist = new Set(snapshot.watchlist);
  for (const p of snapshot.protocols) {
    if (recordsToken(p)) continue;
    const s = screenNoToken(p, findFamily(p));
    if (onWatchlist.has(p.slug)) {
      // The house's list is authoritative: a watchlist slug is always a candidate, even where the
      // reconstructed screen disagrees (parentProtocol is not in the snapshot, so it cannot).
      s.status = 'candidate';
      if (s.exclusions.length > 0) {
        s.flags.push(`on the house watchlist despite: ${s.exclusions.map((e) => e.detail).join('; ')}`);
        s.exclusions = [];
      }
      watchlistMembers.add(p.slug);
    }
    if (
      s.status === 'candidate' &&
      !onWatchlist.has(p.slug) &&
      p.tvl_usd >= snapshot.floor_usd
    ) {
      // Above the floor, records no token, passes every rule this file can check, yet the house's
      // list omits it: the only remaining cause in the watchlist's definition is a parentProtocol
      // record the sealed file does not carry. Say so rather than claim a fresh launch.
      s.flags.push(
        'above the watchlist floor yet off the watchlist itself: DefiLlama likely records a parent protocol the sealed file does not carry, so this is probably a sub-product line',
      );
    }
    (s.status === 'candidate' ? candidates : excluded).push(s);
  }
  candidates.sort((a, b) => (a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0));
  excluded.sort((a, b) => (a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0));
  return { candidates, recorded, excluded, watchlistMembers };
}
