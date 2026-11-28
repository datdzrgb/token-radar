// The sealed token-radar snapshot: types and a strict reader.
//
// input/snapshot.json is frozen DefiLlama data (see input/README.md): every protocol at or above
// $5,000,000 TVL, each carrying exactly the ten fields parsed here, plus the house's watchlist of
// slugs. Nothing in the file ranks, values or flags anything; deriving that is this entry's work.

/** One protocol record: exactly the ten fields the sealed file carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Thrown when input bytes are not a snapshot this program can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const numOrNull = (v: unknown): number | null => (isFiniteNumber(v) ? v : null);

const DAY_MS = 86_400_000;

/** Whole UTC days between two YYYY-MM-DD dates, clamped at zero; null when either is missing or bad. */
export function daysBetween(from: string | null, to: string | null): number | null {
  if (from === null || to === null) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((b - a) / DAY_MS));
}

/** A protocol's age in whole days at the snapshot's as_of date; null when its listing day is unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  return daysBetween(listedAt, asOf);
}

function parseProtocol(v: unknown, i: number): SnapshotProtocol {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw new SnapshotError(`protocol ${i} is not an object`);
  }
  const p = v as Record<string, unknown>;
  if (typeof p.slug !== 'string' || p.slug.length === 0) throw new SnapshotError(`protocol ${i} has no slug`);
  if (typeof p.name !== 'string' || p.name.length === 0) throw new SnapshotError(`protocol ${i} has no name`);
  if (!isFiniteNumber(p.tvl_usd) || p.tvl_usd < 0) throw new SnapshotError(`protocol ${i} has no usable tvl_usd`);
  return {
    slug: p.slug,
    name: p.name,
    category: strOrNull(p.category),
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: p.tvl_usd,
    change_7d: numOrNull(p.change_7d),
    mcap_usd: numOrNull(p.mcap_usd),
    listed_at: strOrNull(p.listed_at),
    gecko_id: strOrNull(p.gecko_id),
    symbol: strOrNull(p.symbol),
  };
}

/** Parse snapshot.json's text, refusing anything that is not the documented shape. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot has no as_of date (YYYY-MM-DD)');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot has no source string');
  if (!isFiniteNumber(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot has no usable floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot has no watchlist of slugs');
  }
  const protocols = o.protocols.map(parseProtocol);
  const seen = new Set<string>();
  for (const p of protocols) {
    if (seen.has(p.slug)) throw new SnapshotError(`slug ${p.slug} appears twice`);
    seen.add(p.slug);
  }
  const index = new Set(protocols.map((p) => p.slug));
  const watchlist = o.watchlist as string[];
  const missing = watchlist.filter((s) => !index.has(s));
  if (missing.length > 0) {
    throw new SnapshotError(`watchlist names ${missing.length} slug(s) not in protocols: ${missing.slice(0, 5).join(', ')}`);
  }
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist };
}
