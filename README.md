[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/buditiawarman999-ship-it/token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/buditiawarman999-ship-it/token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Launch Radar

Entry for the make.fun bounty "Build the best token launch radar".

The radar ranks every launch candidate in the snapshot — protocols whose record carries no token, minus wrapped/staked/bridged products of tokens that already trade and exchange balance sheets (the house watchlist's own eligibility rule, without its $50M floor; the 40-protocol watchlist is always covered) — by an implied token value derived only from the snapshot's own figures:

**implied value = TVL × category multiple × momentum × longevity**

- Category multiple: median market-cap/TVL of tokenized protocols in the same category (≥3 peers), shrunk toward the global median by sample count ((n·median + 3·global)/(n+3)), clamped 0.05×–3×; else the global median.
- Value band: the same shrinkage on the category's 25th/75th percentile peer multiples. The board ranks by the point estimate and prints the band beside it; confidence is downgraded when the band is wider than 6×.
- Momentum: 1 + clamp(7d TVL change, −30%, +60%) / 200.
- Longevity: 0.90 + min(tokenless age, 1500 days) / 1500 × 0.30.

Tokenized protocols are never ranked; they are the comparables that price the board, and the dashboard's methodology section prints their medians, bands and examples. Every row carries a concrete six-step farm plan (setup, core action, weekly cadence, community, monthly eligibility check with total campaign cost, risk/exit) sized by the protocol's TVL tier, worded for its category, and priced with gas ranges for its own chain. Radar presets isolate early finds below the $50M floor, 7-day momentum leaders, and the watchlist.

## Run

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. Node 22, standard library only; the dashboard is vanilla HTML/CSS/JS with no network use.
