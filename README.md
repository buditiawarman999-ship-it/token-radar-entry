[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/buditiawarman999-ship-it/token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/buditiawarman999-ship-it/token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Launch Radar

Entry for the make.fun bounty "Build the best token launch radar".

The radar ranks all 342 protocols whose snapshot record carries no token (the 40-protocol house watchlist included) by an implied token value derived only from the snapshot's own figures:

**implied value = TVL × category multiple × momentum × longevity**

- Category multiple: median market-cap/TVL of tokenized protocols in the same category (≥3 peers, clamped 0.05×–3×), else the global median.
- Momentum: 1 + clamp(7d TVL change, −30%, +60%) / 200.
- Longevity: 0.90 + min(tokenless age, 1500 days) / 1500 × 0.30.

Tokenized protocols are never ranked; they are the comparables that price the board, and the dashboard's methodology section prints their medians with examples. Every row carries a concrete five-step farm plan (setup, core action, weekly cadence, community, risk/exit) sized by the protocol's TVL tier and worded for its category and chains.

## Run

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. Node 22, standard library only; the dashboard is vanilla HTML/CSS/JS with no network use.
