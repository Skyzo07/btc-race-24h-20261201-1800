[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/c/btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Skyzo07/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/c/btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Skyzo07/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/c/btc-race-24h-20261201-1800)

# PeakTrail

A slow trend bot for the 24-hour BTC race on 1-minute cbBTC bars
(`btc-race-24h-20261201-1800`). It waits until several hours agree the trend
is up, rides the move at full size with a trailing stop, and then refuses to
chase the same move twice.

## What the data said

The frozen 24h dev window (1,440 bars, 2026-11-30 18:00Z → 2026-12-01 18:00Z,
closes $58,778 → $60,463, +2.87%) is a grind, not a sprint: an early dip to
$57,832, a steady climb to $61,428 by bar 1025, then choppy hours down to the
close. Only 1 bar moves more than 0.5% in a minute. A full-size round trip
costs ~26 bps (4 bps fee + 2 bps slippage + ~7 bps price impact per side on
~$680k open depth), so a trade has to catch a move much larger than that —
and at the 1-minute scale almost no signal does. Measured on a backtester
replicating the harness fill model (fee + slippage + constant-product impact
on the fill bar's open depth, 1-bar fill latency, flatten at the last close):

| strategy | dev net PnL | trades | max DD |
|---|---:|---:|---:|
| buy-and-hold | +$25.26 | 1 | 1.94% |
| EMA-cross 8/21 (house baseline family) | $0.00 | 0 | 0.00% |
| best Bollinger mean-reversion | −$3.54 | 4 | 1.74% |
| best RSI mean-reversion | −$2.82 | 8 | 1.79% |
| best two-timescale momentum | +$10.26 | 10 | 1.53% |
| Donchian 120/90 | +$33.85 | 4 | 1.13% |
| Donchian entry + 1% trailing stop (n=120) | +$36.78 | 2 | 1.22% |
| **PeakTrail (this bot)** | **+$38.21** | **2** | **1.15%** |

Buy-and-hold passes the dev gate on this window (+$25.26), but it is the
whole move or nothing: it holds through every reversal and gives back the
top. Every fast timing rule either never trades or loses money net of costs.
The profit in this window sits in one sustained rally, and the bot is built
to take exactly that leg and then stop.

## Strategy

- **Entry (flat only).** Buy the whole cash balance when the median of the
  90-, 120- and 180-bar returns is above +0.10% **and** the 180-bar range
  (high − low) / close is at least 0.60%. The median across three horizons
  kills single-spike entries; the range filter kills entries in flat chop.
- **Exit (holding), whichever comes first.** Sell the whole position when the
  same median return falls below −0.60%, **or** when the close drops 1% under
  the highest close seen since entry (a trailing stop that locks in the
  ride's gains instead of waiting for the slow median to turn).
- **Cooldown.** After any exit the bot waits 240 bars before it may enter
  again. On the dev window this is worth +$10.19: without it the bot
  re-enters at bar 1292 and sells at bar 1415 for −$10.19.
- **One position, full size.** Long only, at most one order per reply, each
  order capped at 200 bps of slippage past the close it was decided on.
- **Deterministic.** Float arithmetic on the bar closes alone; no clock, no
  environment, no randomness. Two executions produce identical action logs.

Measured on the real harness (`grade-local --driver process`, dev window):
net PnL **+$38.207867** (return +3.82%), 2 trades, win rate 1.0, max
drawdown 1.145%, fees $0.815450, 0 rejected orders, `trades_ok` and
`drawdown_ok` both true, and net PnL at 2x fees **+$37.377863** — still
strongly positive. The offline backtester predicted +$38.21 / 2 trades /
1.15%; the harness agrees to the cent. Two independent grade runs gave
identical `result_sha256` (`a7bebe64564fd7ed961faea067996abb171961ea61c5a7cffbfab4f359db279f`)
and identical `action_log_sha256` (`e528fd2db856a2862cba66dc885b275b980eb7a50e894957f0b840de46313065`),
and the in-grade L1 regrade reproduced byte for byte.
not a spike: trailing stop 1.0–1.5% × median exit −0.60% × cooldown 240–360
bars all give the same +$38.21, and the same design makes +$20.60 on the
previous round's falling dev window (out-of-sample check, not a tuning
target), where buy-and-hold lost money. The profit is one leg: buy filled at
bar 182 ($58,440) → sell filled at bar 1165 ($60,722), riding the climb from
the early dip and exiting before the late chop.

## Race outlook

The race window is unseen, so nothing here promises a result — but the design
is built for the way 24h BTC windows actually behave: most hours are chop the
bot ignores, and a few hours carry a sustained multi-hour trend it rides at
full size. The dev window's profit came from a single leg, and the bot will
trade just as rarely in the race if the window offers only one real trend.
That patience is the point: every faster variant measured on the dev window
traded 4–60 times and made less or lost money.

Two risks, stated plainly. If the race window trends down all day with no
qualifying uptrend, the bot stays flat, makes 0 trades and fails the race
guardrail (≥1 trade) — the price of refusing to chase noise. And if a trend
reverses faster than the trailing stop can register, the exit gives back up
to ~1% of the leg. Against that: max drawdown on the dev window was 1.15%
against a 25% guardrail, fees are under $1 per round trip, and the 2x-fee
sensitivity stays above +$37, so the margin is cost, not luck with the fee
schedule.

## Run it

The grader runs `node /bot/main.ts` (Node 22, type stripping, stdlib only —
`node:readline` is the only import; the protocol is implemented directly in
`main.ts`, no vendored SDK). Grade locally with the kit CLI, e.g.:

```sh
node <kit>/cli/makefun.mjs grade-local --kit . --bot <repo> --driver process --worktree
```

The bot speaks `agent-fun/bars-replay/v1` (NDJSON stdin/stdout, one batch per
minute, orders fill at the next bar's open) and sends at most one order per
reply.
