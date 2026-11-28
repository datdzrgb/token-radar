// Shared fixtures for the focused tests: small authored snapshots for logic, and a loader for the
// sealed snapshot, which stays outside the repository exactly as the contest run mounts it.
//
//   SNAPSHOT_FILE=/path/to/snapshot.json node --test test/
//
// With no SNAPSHOT_FILE the sealed-snapshot tests skip; the authored-fixture tests always run.

import { existsSync, readFileSync } from 'node:fs';
import { parseSnapshot } from '../lib/snapshot.ts';
import type { Snapshot, SnapshotProtocol } from '../lib/snapshot.ts';

/** One protocol record with every field defaulted to the plainest pre-token shape. */
export function proto(over: Partial<SnapshotProtocol> = {}): SnapshotProtocol {
  return {
    slug: 'proto-x',
    name: 'Proto X',
    category: 'Lending',
    chains: ['Ethereum'],
    tvl_usd: 60_000_000,
    change_7d: 5,
    mcap_usd: null,
    listed_at: '2025-11-14',
    gecko_id: null,
    symbol: null,
    ...over,
  };
}

/** A whole snapshot document: overrides merged over a minimal valid one. */
export function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    as_of: '2026-11-14',
    source: 'test fixture',
    floor_usd: 50_000_000,
    protocols: [],
    watchlist: [],
    ...over,
  };
}

/** The sealed snapshot if the environment provides it, else null so callers can skip. */
export function sealedSnapshot(): Snapshot | null {
  const path = process.env.SNAPSHOT_FILE ?? '/input/snapshot.json';
  if (!existsSync(path)) return null;
  return parseSnapshot(readFileSync(path, 'utf8'));
}
