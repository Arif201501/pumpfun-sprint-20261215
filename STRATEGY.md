# Strategy — robust momentum breakout (Pump.fun 6H Paper Sprint, Dec 15)

## Competition facts this bot is built for

- Template `pumpfun-replay/v2`, protocol `agent-fun/replay/v2`, 10 SOL paper
  capital, ranked by net PnL (lamports), higher is better.
- Prize gate: net PnL > 0 SOL after every fee. Guardrails: round trips of at
  least 0.01 SOL on at least 20 distinct coins, max drawdown ≤ 50%.
- Caps: max 5 open positions, max order 100 bps of real reserve, max 16
  orders per batch, no shorts, no leverage, latency 2 slots.
- Fees: 95 bps protocol + 30 bps creator (fallback) + 105,000 lamports tx fee
  per transaction; failed txs cost 200 bps. Round trip ≈ 1.25% + fixed fees,
  so a trade must move well over ~2% to profit.
- Determinism: the entry runs twice; the two action logs must match byte for
  byte.
- The final window is 6 hours of chain data collected after entries close, so
  parameters must be robust flat-region points, not dev-window peaks.

## Thesis

Most new pump.fun curves die. The only entries worth the fee load are breakouts
backed by real, broad buying: accelerating net inflow from many distinct
wallets, price at a fresh high, on a curve mature enough to have real
reserves. Mean reversion is avoided: buying falling curves pays the fee and
keeps falling.

## Entry signal (all must hold)

Evaluated on the curve's recorded trade tape, in slots (~0.4 s/slot):

| Condition | Value |
|---|---|
| Curve age since CreateEvent | ≥ 450 slots (~3 min) |
| Real SOL reserves | 10–85 SOL |
| Last trade recency | within 150 slots (~1 min) |
| Net inflow, 10-min window (1500 slots) | ≥ 3.5 SOL |
| Buy trades in window | ≥ 4 |
| Distinct buying wallets in window | ≥ 8 |
| Largest wallet share of window buy SOL | ≤ 60% |
| Acceleration: newer-half net inflow | ≥ 1.5× older half, and > 0 |
| Price vs 10-min window high | ≥ 97% (within 3%) |
| Impulse vs 30-min base price (4500 slots) | +8% to +50% |
| Freshness: price 5 min ago (750 slots) | at least 4% below now |

## Sizing and risk

- One fixed **0.1 SOL** buy per coin, no pyramiding, **1 entry per coin**
  (re-entry attempts on the same curve lost money in sweeps: maxEntries 2
  dropped sim dev net to +0.051531 SOL and 2×-fee net below zero at nearHigh 0.95).
- Max **5** open positions, max **0.25 SOL** total exposure at cost
  (2.5% of capital), buy slippage cap **1000 bps** (sells at 10000 bps).
- Stake is 0.1 SOL, not 0.02–0.05 SOL: the fixed 105,000-lamport tx fee per
  side makes smaller stakes fee-dominated (proven in the previous edition;
  stake 0.08 SOL also scored lower here: +0.125554 vs +0.157893 SOL in the local sim).
- **Drawdown halt:** new entries stop for the rest of the run if equity falls
  30% below its peak; open positions still exit normally.

## Exits (checked before entries, every batch)

- Take-profit **+10%** over cost.
- Stop-loss **−8%** under cost (the wide end of the researched −6…−8% range;
  narrower stops are whipsawed by gap noise on this tape).
- Trailing stop **6%** under peak value, armed once value ≥ cost × 1.10.
- Fade exit when 5-minute net flow < **−0.15 SOL**.
- Time stop after **3750 slots (~25 min)**, waived while up ≥ 5%.

## Guardrail pacing

If distinct coins traded lag a linear pace toward **21 coins** over the
6-hour window (block time), the bot opens a **0.012 SOL** probe round trip —
buy, then sell whole as soon as it lands — on a liquid curve (real reserves
≥ 1.8 SOL) whose last trade was a buy and whose 5-minute net flow is
non-negative, at most 1 probe open at a time. Probes pace on coins only;
fills are not a guardrail.

## Determinism

No wall clock, no randomness, no environment reads. Decisions depend only on
batch slot, event block_time, and insertion-ordered maps fed by the batch
stream.

## Validation on this edition's dev kit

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

## Known risks (stated plainly)

- The dev window is one sample; the final window is unseen. Split and stress
  results above show how much of the dev score depends on this window's coins.
- Known parameter cliffs are avoided with margin, not approached: at
  nearHigh 0.95, minNetSol below ~3 SOL collapsed; at the shipped 0.97 the
  ×0.8 variant (2.8 SOL) stays positive (+0.064411 SOL sim net), and the
  shipped 3.5 SOL keeps margin above the cliff either way. Stake ≤ 0.05 SOL
  is eaten by fixed fees.
- A bad final window can still fail the PnL > 0 gate; no parameter choice
  removes that risk, it only prices it.
