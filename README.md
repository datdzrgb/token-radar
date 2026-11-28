# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/datdzrgb/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/datdzrgb/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot: it screens every tracked protocol into
pre-token candidates, recorded-token listings and documented exclusions; prices each candidate at
the market's own category peer multiple (winsorised, shrunk toward the global median) tilted by
7-day momentum and time tracked without a token; cross-checks every value against a growth × age
cohort diagnostic; and writes a costed, timed farm plan per protocol — rendered as a fully static,
no-network dashboard.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/input/snapshot.json
```

Then open `out/dashboard/index.html` in a browser — it renders entirely from `file://`.
Node.js 22.18 or later; standard library only, no dependencies.

## Test and check

```sh
SNAPSHOT_FILE=/path/to/input/snapshot.json node --test 'test/*.test.ts'   # 31 checks
node tools/browser-check.mjs                                            # render checks over file://
node tools/browser-check.mjs --capture                                  # checks + rewrite screenshots/
```

`browser-check.mjs` drives a real Chrome (capture-time only, `CHROME_BIN` overrides discovery)
and asserts the board renders, search and the watchlist filter count correctly, a numeric column
sorts by value, a detail page shows its equation and seven steps and navigates back — and that no
resource on the page was fetched over the network. Without `SNAPSHOT_FILE` the sealed-snapshot
tests skip; the snapshot is never committed.

## Layout

- `main.ts` — generator entrypoint (board.json, data.js, dashboard/, screenshots/, dossier.json)
- `lib/` — snapshot parser, screening, valuation, farm plans, board assembly, held-out check
- `dashboard/` — the static page (its generated data lands beside it as `z-data.js`)
- `screenshots/` — the three required captures (01-board is the dossier cover)
- `vendor/makefun-board.ts` — the kit's dossier helper, unchanged
- `test/` — `node --test` unit checks
- `tools/browser-check.mjs` — the repeatable file:// render check and capture tool

## The model, honestly

`implied = tvl × peer multiple × growth × maturity` — the peer multiple is the winsorised
median mcap/TVL of recorded-token protocols in the same category, shrunk toward the global
median; growth and maturity are bounded tilts from the snapshot's own change_7d and listed_at.
A held-out check prices every listed peer with a multiple built without it and reports the
median miss — real numbers, not a launch backtest. Every figure on the page is a conditional
estimate: the board states what a protocol might be worth *if* its token record existed, and
its farm plans verify a signal before they spend a dollar.

## Submitting (owner actions only — requires Tien's approval first)

**Nothing below runs without Tien's explicit approval.** Signing and submitting are
owner-only steps; the signature is an off-chain message, and entering costs no fee.
Competition: <https://make.fun/bounty/token-radar-01> — entries close **Dec 14 2026 10:00 UTC**.

1. Commit and push this working tree to `datdzrgb/token-radar` and note the commit's
   40-character SHA — the GitHub route submits that exact commit, and the repository must
   be **public** (and stay public through verification; making it private disqualifies).
   The sealed snapshot is not in the repo.
2. GitHub repo settings → About: set the website link to a make.fun page
   (`https://make.fun/bounty/token-radar-01`) and the topic `makefun`. That is all the
   `repo_about` check needs; the three badges above satisfy `repo_readme` at that commit.
3. Bundle the agent-session transcripts, then run the kit's own preflight, from the
   unpacked kit (`<kit>` = its absolute path; `<repo>` = this checkout):

   ```sh
   node <kit>/cli/makefun.mjs bundle --repo <repo> --system-prompt <prompt-file> --effort <level> --out transcripts.tar.gz --redact "<private text>"
   node <kit>/cli/makefun.mjs check --kit <kit> --repo <repo> --transcripts transcripts.tar.gz
   ```

4. Submit the GitHub route (the keypair signs the `make.fun entry v1` message — the wallet
   in `.makefun/owner.json` is the payout address):

   ```sh
   node <kit>/cli/makefun.mjs submit --competition token-radar-01 --repo-url https://github.com/datdzrgb/token-radar --commit <40-char sha> --title "Token Radar" --bundle transcripts.tar.gz --keypair <wallet-keypair.json>
   ```

5. Follow it with `node <kit>/cli/makefun.mjs status --submission <id>`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
