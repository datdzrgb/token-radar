// Farm plans: for every board row, a concrete, costed, timed sequence of steps to farm that
// protocol. Every figure in a step comes from the protocol's own record — its category picks the
// action, its first listed chain picks the wallet and gas budget, its TVL picks the position size,
// and its age picks the holding window. No protocol name is special-cased; the same builder writes
// every plan.

import type { SnapshotProtocol } from './snapshot.ts';

/** What one chain costs and asks of a farmer. */
export interface ChainProfile {
  /** Typical cost of one transaction in USD (a planning figure, stated as an estimate). */
  tx_usd: number;
  /** The wallet a farmer needs for it. */
  wallet: string;
  /** The asset it burns for fees. */
  gas_asset: string;
  /** EVM tooling applies (address reuse, Rabby/MetaMask, low fees). */
  evm: boolean;
}

const EVM_WALLET = 'an EVM wallet such as Rabby or MetaMask';

/** Chains named in this snapshot that need their own wallet or carry unusual fees. */
const CHAIN_PROFILES: Record<string, ChainProfile> = {
  Ethereum: { tx_usd: 4, wallet: EVM_WALLET, gas_asset: 'ETH', evm: true },
  Binance: { tx_usd: 0.15, wallet: EVM_WALLET, gas_asset: 'BNB', evm: true },
  Avalanche: { tx_usd: 0.15, wallet: EVM_WALLET, gas_asset: 'AVAX', evm: true },
  Polygon: { tx_usd: 0.05, wallet: EVM_WALLET, gas_asset: 'POL', evm: true },
  Fantom: { tx_usd: 0.05, wallet: EVM_WALLET, gas_asset: 'FTM', evm: true },
  Solana: { tx_usd: 0.01, wallet: 'a Solana wallet such as Phantom', gas_asset: 'SOL', evm: false },
  Bitcoin: { tx_usd: 3, wallet: 'a Bitcoin wallet', gas_asset: 'BTC', evm: false },
  Bittensor: { tx_usd: 0.05, wallet: 'a Bittensor wallet such as the TAO wallet', gas_asset: 'TAO', evm: false },
  Ripple: { tx_usd: 0.01, wallet: 'an XRP wallet such as Xaman', gas_asset: 'XRP', evm: false },
  Stellar: { tx_usd: 0.01, wallet: 'a Stellar wallet such as Lobstr', gas_asset: 'XLM', evm: false },
  Algorand: { tx_usd: 0.01, wallet: 'an Algorand wallet such as Pera', gas_asset: 'ALGO', evm: false },
  Tron: { tx_usd: 1.5, wallet: 'a Tron wallet such as TronLink', gas_asset: 'TRX (or energy)', evm: false },
  Sui: { tx_usd: 0.02, wallet: 'a Sui wallet', gas_asset: 'SUI', evm: false },
  Aptos: { tx_usd: 0.01, wallet: 'an Aptos wallet such as Petra', gas_asset: 'APT', evm: false },
  Near: { tx_usd: 0.01, wallet: 'a NEAR wallet', gas_asset: 'NEAR', evm: false },
  Flow: { tx_usd: 0.01, wallet: 'a Flow wallet', gas_asset: 'FLOW', evm: false },
  Stacks: { tx_usd: 0.1, wallet: 'a Stacks wallet such as Leather', gas_asset: 'STX', evm: false },
  Zcash: { tx_usd: 0.05, wallet: 'a Zcash wallet such as Zashi', gas_asset: 'ZEC', evm: false },
  Aleo: { tx_usd: 0.05, wallet: 'an Aleo wallet such as Leo', gas_asset: 'ALEO', evm: false },
  Noble: { tx_usd: 0.05, wallet: 'a Cosmos wallet such as Keplr', gas_asset: 'USDC', evm: false },
  'Babylon Genesis': { tx_usd: 0.05, wallet: 'a Cosmos wallet such as Keplr', gas_asset: 'BABY', evm: false },
  Provenance: { tx_usd: 0.05, wallet: 'a Cosmos wallet such as Keplr', gas_asset: 'HASH', evm: false },
  Saga: { tx_usd: 0.05, wallet: 'a Cosmos wallet such as Keplr', gas_asset: 'SAGA', evm: false },
  Kava: { tx_usd: 0.1, wallet: 'a Cosmos or EVM wallet', gas_asset: 'KAVA', evm: false },
  ZIGChain: { tx_usd: 0.05, wallet: 'a Cosmos wallet such as Keplr', gas_asset: 'ZIG', evm: false },
  Proton: { tx_usd: 0.01, wallet: 'a Proton wallet such as WebAuth', gas_asset: 'XPR', evm: false },
  Qubic: { tx_usd: 0.01, wallet: 'a Qubic wallet', gas_asset: 'QU', evm: false },
  Starknet: { tx_usd: 0.05, wallet: 'a Starknet wallet such as Braavos or Argent', gas_asset: 'STRK', evm: false },
  'Hyperliquid L1': { tx_usd: 0.05, wallet: 'a Hyperliquid account funded by USDC on Arbitrum', gas_asset: 'HYPE/USDC', evm: false },
};

/** Chains in the snapshot that are not EVM but carry no profile of their own above. */
const NON_EVM_DEFAULT: ChainProfile = {
  tx_usd: 0.1,
  wallet: "the network's own wallet from its docs",
  gas_asset: 'its native asset',
  evm: false,
};

const EVM_DEFAULT: ChainProfile = {
  tx_usd: 0.15,
  wallet: EVM_WALLET,
  gas_asset: 'ETH or the chain token',
  evm: true,
};

/** The fee profile of a chain name, with a safe low-fee EVM default for anything unlisted. */
export function chainProfile(chain: string | null): ChainProfile {
  if (chain === null) return { tx_usd: 0.5, wallet: 'a compatible wallet from the protocol docs', gas_asset: 'its native asset', evm: true };
  const hit = CHAIN_PROFILES[chain];
  if (hit !== undefined) return hit;
  // Well-known non-EVM names in this snapshot not profiled above.
  const nonEvm = new Set(['TON', 'Cardano', 'Polkadot', 'Icp', 'Hedera', 'Waves', 'Eos', 'Tezos', 'Multiversx']);
  return nonEvm.has(chain) ? NON_EVM_DEFAULT : EVM_DEFAULT;
}

/** The protocol's farm chain: the first chain its record names, or null. */
export function farmChain(p: SnapshotProtocol): string | null {
  return p.chains.length > 0 ? p.chains[0]! : null;
}

/** Position size in USD from the protocol's own TVL: enough to read as real activity there. */
export function positionSizeUsd(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 250;
  if (tvlUsd >= 250_000_000) return 200;
  if (tvlUsd >= 50_000_000) return 150;
  if (tvlUsd >= 10_000_000) return 100;
  return 75;
}

/** Days to hold the position, from how long the protocol has been tracked: newer runs get more. */
export function holdDays(ageDays: number | null): number {
  if (ageDays === null) return 45;
  if (ageDays < 120) return 75;
  if (ageDays < 365) return 60;
  return 45;
}

/** A category's primary and secondary farming actions, in a farmer's words, plus the
   risk to watch while the position is open. Every action is conditional — the snapshot
   cannot prove a product exists, so the steps say to check what the protocol offers. */
interface CategoryPlay {
  primary: (p: SnapshotProtocol, capital: number, chain: string) => string;
  secondary: (p: SnapshotProtocol, chain: string) => string;
  risk: (p: SnapshotProtocol, chain: string) => string;
}

const CATEGORY_PLAYS: [RegExp, CategoryPlay][] = [
  [/uncollateralized lending/i, {
    primary: (p, c, ch) => `if ${p.name} lists an open credit pool on ${ch}, supply $${c} of USDC into it`,
    secondary: (p, ch) => `keep the deposit lent out and check ${p.name}'s utilisation page on ${ch} once`,
    risk: () => `credit pools carry borrower default risk: size the position so a full loss is acceptable`,
  }],
  [/lending|cdp|collateral management/i, {
    primary: (p, c, ch) => `if ${p.name} runs a lending market on ${ch}, supply $${c} of collateral into its deepest one, then borrow about half of it back and hold both sides`,
    secondary: (p, ch) => `repay a slice of the borrow and re-borrow it on ${p.name} on ${ch}, so the position shows two-way use`,
    risk: () => `the borrowed side can be liquidated: keep the loan-to-value conservative and set a health-factor alert`,
  }],
  [/cdp manager/i, {
    primary: (p, c, ch) => `if ${p.name} lets you open a collateral position on ${ch}, deposit $${c} and mint its debt asset`,
    secondary: (p, ch) => `adjust the position's collateral once so the account shows active management on ${p.name}`,
    risk: () => `the minted asset can depeg and the vault can be liquidated: keep collateral well above the minimum`,
  }],
  [/dexs|liquidity manager/i, {
    primary: (p, c, ch) => `if ${p.name} lists pools on ${ch}, provide $${c} of liquidity to its highest-volume one and keep the LP position open`,
    secondary: (p, ch) => `run one small swap through ${p.name} on ${ch} so the wallet both swaps and provides`,
    risk: () => `LP positions lose to price divergence: prefer a correlated pair and set a divergence level at which you exit`,
  }],
  [/basis trading|leveraged farm/i, {
    primary: (p, c, ch) => `if ${p.name} offers a basis or delta-neutral product on ${ch}, deposit $${c} of USDC into it`,
    secondary: (p, ch) => `watch the product's funding and accrued yield on ${p.name} and leave the deposit compounding`,
    risk: () => `basis trades unwind when funding flips or a leg depegs: check funding weekly and exit on a sustained flip`,
  }],
  [/yield|aggregator|risk curators|capital allocator|farm/i, {
    primary: (p, c, ch) => `if ${p.name} offers a deposit vault on ${ch}, place $${c} of USDC into its largest or longest-running one and keep the shares`,
    secondary: (p, ch) => `claim or reinvest the vault's first yield event on ${p.name} so the account shows recurring activity`,
    risk: () => `curator vaults carry strategy and smart-contract risk: read the vault's strategy page and cap exposure`,
  }],
  [/derivative|interest rate|options/i, {
    primary: (p, c, ch) => `if ${p.name} takes margin on ${ch}, deposit $${c} and open one small position`,
    secondary: (p, ch) => `open one hedge or roll on ${p.name} so the account shows more than a single deposit`,
    risk: () => `derivatives liquidate: keep leverage at or under 2x and use a stop or alert on the position`,
  }],
  [/rwa|real world/i, {
    primary: (p, c, ch) => `if ${p.name} offers a yield-bearing asset on ${ch}, mint or subscribe for $${c} of it and hold`,
    secondary: (p, ch) => `check the asset's first distribution or NAV update inside ${p.name}'s app`,
    risk: () => `RWA assets can carry redemption windows and lockups: read the redemption terms before sizing`,
  }],
  [/prediction/i, {
    primary: (p, c, ch) => `fund ${p.name} on ${ch} with $${c} and, if markets are open, place small positions across two or three of them`,
    secondary: (p, ch) => `leave one resting limit order open on ${p.name} and resolve or close one market`,
    risk: () => `every position can resolve to zero: size each market so a total loss stays small`,
  }],
  [/insurance|cover/i, {
    primary: (p, c, ch) => `if ${p.name} sells or underwrites cover on ${ch}, put $${c} into it`,
    secondary: (p, ch) => `keep the position through one epoch and review ${p.name}'s claims or staking page`,
    risk: () => `underwritten capital can be drawn by claims: read the claims history before sizing`,
  }],
  [/payment/i, {
    primary: (p, c, ch) => `fund ${p.name} on ${ch} with $${c} and route a real payment or channel through it`,
    secondary: (p, ch) => `run a second transfer or rebalance so the account shows repeat payment flow`,
    risk: () => `payment rails rarely hold a balance risk, but channels can lock funds: test a small transfer first`,
  }],
  [/restaking|staking pool|stake/i, {
    primary: (p, c, ch) => `if ${p.name} accepts delegation on ${ch}, delegate $${c} of the chain's staking asset and keep it bonded`,
    secondary: (p, ch) => `re-delegate or restake the reward once so the stake shows active management`,
    risk: () => `staking carries slashing and unbonding delays: check the unbonding period before sizing`,
  }],
  [/stablecoin|wrapper|dual-token/i, {
    primary: (p, c, ch) => `if ${p.name} mints a stable asset on ${ch}, mint or wrap $${c} of it and hold it in the wallet`,
    secondary: (p, ch) => `deploy part of the minted asset into a pool or savings module ${p.name} itself offers, if it offers one`,
    risk: () => `a stable asset can depeg: set a price level below which you unwind back to the underlying`,
  }],
  [/index|indexes/i, {
    primary: (p, c, ch) => `if ${p.name} mints an index share on ${ch}, mint $${c} of it and hold`,
    secondary: (p, ch) => `hold through one rebalance and check ${p.name}'s constituents page`,
    risk: () => `index shares track their basket: check the constituents so the exposure is one you want`,
  }],
  [/chain\b|infrastructure/i, {
    primary: (p, c, ch) => `if ${p.name} has a live network, bridge $${c} onto it and deploy in its most-used app`,
    secondary: (p) => `use two more of ${p.name}'s native apps so the wallet shows real on-chain use`,
    risk: () => `bridges and young chains carry the highest smart-contract risk: keep the bridged amount small`,
  }],
  [/governance|incentive/i, {
    primary: (p, c, ch) => `if ${p.name} runs an incentive programme on ${ch}, deposit $${c} into it and lock or vote it`,
    secondary: (p, ch) => `cast a vote or claim one incentive on ${p.name} so the account participates in governance`,
    risk: () => `locked positions cannot exit quickly: confirm the lock period before committing`,
  }],
  [/otc|marketplace|card|commerce/i, {
    primary: (p, c, ch) => `fund ${p.name} on ${ch} with $${c} and complete one trade, order or spend`,
    secondary: (p, ch) => `complete a second order or purchase so the account is not a one-off`,
    risk: () => `counterparty and platform custody risk apply: keep only what you are actively using on it`,
  }],
  [/privacy|anchor btc|decentralized btc|cedefi|collateral markets|cross chain/i, {
    primary: (p, c, ch) => `if ${p.name} offers a deposit product on ${ch}, place $${c} into it and keep the position live`,
    secondary: (p, ch) => `use a second feature ${p.name} offers (a withdrawal path, pool or module) once`,
    risk: () => `wrapped and bridged assets carry issuer and bridge risk: verify the backing before sizing`,
  }],
  [/./, {
    primary: (p, c, ch) => `if ${p.name} offers a deposit product on ${ch}, place $${c} of USDC into it and keep the position open`,
    secondary: (p, ch) => `use a second function of ${p.name} on ${ch} so the wallet shows repeat use`,
    risk: () => `every on-chain position carries smart-contract risk: cap exposure to what you can lose`,
  }],
];

/** The play for a category string, first matching rule wins; the last rule always matches. */
export function playFor(p: SnapshotProtocol): CategoryPlay {
  const cat = p.category ?? '';
  for (const [re, play] of CATEGORY_PLAYS) {
    if (re.test(cat)) return play;
  }
  return CATEGORY_PLAYS[CATEGORY_PLAYS.length - 1]![1];
}

const clamp = (s: string, max = 600): string => (s.length <= max ? s : `${s.slice(0, max - 4)}...`);

const money = (n: number): string => (n < 1 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`);

/** The numbers a plan is built from, kept beside the steps so the detail view can price the spend. */
export interface FarmParams {
  chain: string | null;
  wallet: string;
  tx_usd: number;
  capital_usd: number;
  weekly_usd: number;
  hold_days: number;
}

/** A farm plan: the seven step strings plus the parameters they were priced from. */
export interface FarmPlan {
  steps: string[];
  params: FarmParams;
}

/** A farm plan for one candidate: seven steps, each carrying its cost and its time.
   The snapshot proves no eligibility, so step one is always verification. */
export function farmPlan(p: SnapshotProtocol, age: number | null, watchlistMember: boolean, floorUsd = 50_000_000): FarmPlan {
  const chain = farmChain(p);
  const chainName = chain ?? 'its main network';
  const prof = chainProfile(chain);
  const capital = positionSizeUsd(p.tvl_usd);
  const hold = holdDays(age);
  const play = playFor(p);
  const weekly = Math.max(1, Math.round(prof.tx_usd * 4));
  const floorM = Math.round(floorUsd / 1e6);
  const tvlM = Math.round(p.tvl_usd / 1e6);
  const extraChains = p.chains.length > 1
    ? ` The record also lists ${p.chains.slice(1, 3).join(' and ')}: check the protocol's own docs for which deployments any programme covers before spreading capital.`
    : '';
  const standing = watchlistMember
    ? `It sits on the snapshot's watchlist at $${tvlM}M TVL, at or above its $${floorM}M floor`
    : p.tvl_usd >= floorUsd
      ? `It records $${tvlM}M TVL, at or above the snapshot's $${floorM}M floor yet off its watchlist — most such rows are sub-products of a tracked protocol, so confirm it runs its own programme first`
      : `It records $${tvlM}M TVL, below the snapshot's $${floorM}M floor, so it is an early-signal row: a longer hold and a smaller position make sense here`;
  const steps = [
    `Verify the signal first: check ${p.name}'s official docs, governance forum and announcement channels for a live points programme or a stated token plan — the snapshot records no token, which is not proof one is coming, so skip this row if nothing credible exists. Cost: nothing but attention. Time: about 15 minutes.`,
    `Set up ${prof.wallet} for ${chainName}, fund it with the gas asset (${prof.gas_asset.trim()}) and move $${capital} of capital there only if the verification above holds. Cost: about ${money(prof.tx_usd * 2)} for the first transactions. Time: about 10 minutes.`,
    `${play.primary(p, capital, chainName)}.${extraChains} Cost: the $${capital} position plus about ${money(prof.tx_usd)} of fees. Time: 15 to 30 minutes.`,
    `${play.secondary(p, chainName)}. Cost: about ${money(prof.tx_usd)} of fees. Time: about 10 minutes.`,
    `Make one qualifying interaction each week on ${p.name} (a deposit, borrow, swap, vote or claim) so activity spans several weekly snapshots — cadence is a guess at what programmes reward, not a promise. Cost: about ${money(weekly)} of fees a week. Time: about 10 minutes a week.`,
    `Hold the position at least ${hold} days, and manage the risk while you do: ${play.risk(p, chainName)}. Unwind to the wallet's base asset if the protocol's signal dies or the position sours. ${p.name} ${age === null ? 'reports no listing date, so a steady window matters more' : `has been tracked ${age} days`}; ${standing}. Cost: the $${capital} stays deployed. Time: ${hold} days.`,
    `Check ${p.name}'s own points, rewards or eligibility page monthly and only ever claim from a link the protocol itself publishes — eligibility is never promised and no step here guarantees a reward. Log the wallet, dates, tx hashes and position size so the farm can be repeated, unwound or proven later. Cost: nothing to check; never pay a site to claim. Time: about 10 minutes a month.`,
  ];
  return {
    steps: steps.map((s) => clamp(s.charAt(0).toUpperCase() + s.slice(1))),
    params: {
      chain,
      wallet: prof.wallet,
      tx_usd: prof.tx_usd,
      capital_usd: capital,
      weekly_usd: weekly,
      hold_days: hold,
    },
  };
}

/** The step strings alone, for the board rows. */
export function farmSteps(p: SnapshotProtocol, age: number | null, watchlistMember: boolean, floorUsd = 50_000_000): string[] {
  return farmPlan(p, age, watchlistMember, floorUsd).steps;
}
