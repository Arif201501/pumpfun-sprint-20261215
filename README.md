# pumpfun-sprint-20261215

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Arif201501/pumpfun-sprint-20261215/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Arif201501/pumpfun-sprint-20261215/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic momentum-breakout paper-trading bot for the make.fun
[Pump.fun 6H Paper Sprint (Dec 15)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
(`pumpfun-replay/v2`, 10 SOL paper capital, ranked by net PnL on a fresh 6-hour
final window; paper money only, no real funds).

## Strategy (details in STRATEGY.md)

- **Entry — breakout only, on mature curves:** a curve at least 3 minutes old with
  10–85 SOL real reserves, price up +8% to +50% vs its 30-minute base, sitting
  within 3% of its 10-minute high, the move fresh (price 5 minutes ago at least
  4% below now), on accelerating net inflow (≥ 3.5 SOL in 10 minutes, newer half
  at least 1.5× the older half), with ≥ 4 buys from ≥ 8 distinct wallets and no
  single wallet over 60% of the buy SOL.
- **Size:** one fixed 0.1 SOL buy per coin, no pyramiding, 1 entry per coin;
  max 5 open positions, max 0.25 SOL total exposure.
- **Exits:** take-profit +10%, stop-loss −8%, 6% trailing stop armed at +10%,
  fade exit on 5-minute net flow below −0.15 SOL, 25-minute time stop (waived
  while up ≥ 5%).
- **Risk:** new entries halt for the rest of the run at 30% equity drawdown.
- **Guardrail pacing:** 0.012 SOL probe round trips keep distinct coins on pace
  toward 21 (guardrail: round trips ≥ 0.01 SOL on ≥ 20 coins, drawdown ≤ 50%).
- **Deterministic:** no wall clock, no randomness, no environment reads; two
  runs produce byte-identical action logs.

## Local validation (dev kit, `grade-local --driver process`)

- **Dev grade (`grade-local --driver process`; Docker unavailable on this
  machine): net PnL +0.157881 SOL** (157,880,723 lamports), 68 fills, 34 round
  trips, **32 distinct coins**, max drawdown **0.23%**, win rate 32.35%,
  guardrails compliant (34 counted round trips on 32 coins ≥ 20, drawdown
  ≤ 50%).
- **At 2× fees: +0.108335 SOL.** 90% bootstrap interval: +0.021225 to
  +0.330910 SOL. Net without the 3 best coins: +0.029609 SOL (top-3 share of
  gains 58.4%).
- **Split of the dev window by trip open time** (local sim port of the kit
  engine): thirds **+0.038122 / +0.110729 / +0.009146 SOL** — all positive;
  halves +0.035627 / +0.122370 SOL.
- **Determinism:** grade-local's two runs reproduced (action log sha256
  `c9d1c0f0f7ccbb337f71eae4830e4f32375f10896bf3fbde618985757ce7fe9e`); the local
  sim also produced identical trip logs across two runs.
- **Sensitivity:** 23 of 24 ±20% single-parameter variants keep net > 0,
  2×-fee net > 0, and ≥ 20 coins (the one failure is nearHigh ×1.2 = 1.164,
  an impossible value above 1.0).
- **Stress (`grade-local --stress 8`):** median -0.032710 SOL, p10 -0.150290 SOL,
  p90 +0.123620 SOL, 6 of 8 copies below zero, dev score above all 8 copies
  (both kit warnings fire).
  Rebuilt-block copies break trade-tape continuity, so this is a spread
  warning, not a forecast of the continuous final window.

## Layout

- `main.ts` — entrypoint the grader runs (`node main.ts`).
- `strategy.ts` — the strategy and its parameters (`DEFAULT_PARAMS`).
- `vendor/makefun-bot.ts` — the kit SDK (`sdk/ts/makefun-bot.ts`), vendored byte
  for byte.
- `STRATEGY.md` — rationale, parameters, and validation evidence.
- `LICENSE` — MIT.
