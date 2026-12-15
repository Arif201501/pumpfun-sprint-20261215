// Robust momentum-breakout strategy for the pump.fun bonding-curve paper replay
// (agent-fun/replay/v2, make.fun Pump.fun 6H Paper Sprint, Dec 15 edition).
//
// Thesis: most new pump.fun curves die, so only breakouts backed by real, broad
// buying are worth the ~1.25% round-trip fee. A curve qualifies when, inside a
// 10-minute window, at least 3.5 SOL of net inflow arrived from at least 8
// distinct buyers (no wallet over 60% of buy SOL), the newer half of the window
// carries at least 1.5x the older half's net inflow, price sits within 3% of
// the window high, the 30-minute impulse is +8%..+50%, and the move is fresh
// (price 5 minutes ago still at least 4% below now). Only mature curves with
// 10-85 SOL of real reserves are traded; fresh-curve breakouts are mostly tops.
//
// Sizing: one fixed 0.1 SOL buy per coin, no pyramiding, at most 5 positions
// open and 0.25 SOL total exposure (2.5% of the 10 SOL paper capital). The
// 0.1 SOL stake is deliberate: the fixed 105,000-lamport tx fee per side makes
// stakes of 0.05 SOL or less fee-dominated. Breadth (>= 20 coins) comes from
// many small independent entries, never from concentrating on a few coins.
//
// Exits are mechanical and checked before entries every batch: take-profit
// +10% over cost, stop-loss -8%, a 6% trailing stop armed at +10%, a fade exit
// when 5-minute net flow drops below -0.15 SOL, and a 25-minute time stop
// (waived while up at least 5%). A 30% equity drawdown from peak halts new
// entries for the rest of the run; open positions still exit normally.
//
// Guardrail pacing: the run must end with round trips of >= 0.01 SOL on at
// least 20 coins. If distinct coins traded lag a linear pace toward 21 coins
// over the 6-hour window, the bot opens a 0.012 SOL probe round trip (buy,
// sell whole as soon as it lands) on a liquid curve whose last trade was a buy
// and whose 5-minute net flow is non-negative. Probes pace on coins only.
//
// Parameters are the flat-region points proven on the previous edition's dev
// window (net +0.127926 SOL, 31 coins, max drawdown 0.23%, +0.081159 SOL at
// 2x fees), with one adjustment re-validated on this edition's dev kit:
// nearHigh 0.97 instead of 0.95 (the 0.97-0.975 plateau; neighbours 0.965 and
// 0.98 stay strongly positive, and all three dev thirds turn positive). See
// STRATEGY.md for the exact numbers. Known cliffs are avoided, not approached: minNetSol below
// ~3 SOL collapses, so 3.5 SOL keeps margin; stake <= 0.05 SOL is eaten by
// fixed fees, so stake stays 0.1 SOL.
//
// Deterministic by construction: no wall clock, no randomness, no environment
// reads. Decisions depend only on batch slot, block_time carried by events,
// and insertion-ordered maps fed by the batch stream, so two runs produce
// byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry lookback window in slots (~0.4 s/slot: 1500 slots ~= 10 minutes). */
  windowSlots: number;
  /** Longer lookback for the impulse base price (4500 slots ~= 30 minutes). */
  baseSlots: number;
  /** Minimum curve age before entry, in slots (450 ~= 3 minutes). */
  minAgeSlots: number;
  /** Minimum net buy SOL (buys minus sells) inside the entry window. */
  minNetSol: number;
  /** Minimum buy trades inside the entry window. */
  minBuys: number;
  /** Minimum distinct buying wallets inside the entry window. */
  minBuyers: number;
  /** Impulse floor vs the base price. */
  minImpulse: number;
  /** Impulse ceiling vs the base price (do not chase a curve that already ran). */
  maxImpulse: number;
  /** Newer-half net inflow must be at least this multiple of the older half's. */
  accel: number;
  /** Price now must be at least this share of the entry window's high. */
  nearHigh: number;
  /** Largest single wallet's share of window buy SOL (rug/dev-buy tell). */
  maxBuyerShare: number;
  /** Curve real SOL bounds at entry (mature curves only). */
  minRqSol: number;
  maxRqSol: number;
  /** SOL spent on one position (single buy, no adds). */
  stakeSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage allowed on buys in bps (sells always go out at 10000). */
  buySlipBps: number;
  /** Take-profit as a fraction over cost. */
  takeProfit: number;
  /** Stop-loss as a fraction under cost. */
  stopLoss: number;
  /** Trailing stop as a fraction under the position's peak value. */
  trail: number;
  /** Trailing stop arms once value reaches cost * (1 + trailArm). */
  trailArm: number;
  /** Fade lookback in slots (750 ~= 5 minutes). */
  fadeSlots: number;
  /** Exit when net SOL over the fade window falls below minus this. */
  fadeNetSol: number;
  /** Exit after this many slots held, unless up enough. */
  maxHoldSlots: number;
  /** Time stop is waived while the position is up at least this much. */
  holdIfUp: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldownSlots: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most momentum positions open at once. */
  maxMain: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Halt new entries once equity falls this far below its peak. */
  haltDrawdown: number;
  /** Guardrail pacing target: distinct coins by the end of the window. */
  targetCoins: number;
  /** Seconds the pace is measured over (the 6-hour window). */
  paceSecs: number;
  /** Size of one probe round trip in SOL. */
  probeSol: number;
  /** Most probe round trips open at once. */
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  windowSlots: 1500,
  baseSlots: 4500,
  minAgeSlots: 450,
  minNetSol: 3.5,
  minBuys: 4,
  minBuyers: 8,
  minImpulse: 0.08,
  maxImpulse: 0.5,
  accel: 1.5,
  nearHigh: 0.97,
  maxBuyerShare: 0.6,
  minRqSol: 10,
  maxRqSol: 85,
  stakeSol: 0.1,
  minBuySol: 0.01,
  buySlipBps: 1000,
  takeProfit: 0.1,
  stopLoss: 0.08,
  trail: 0.06,
  trailArm: 0.1,
  fadeSlots: 750,
  fadeNetSol: 0.15,
  maxHoldSlots: 3750,
  holdIfUp: 0.05,
  cooldownSlots: 2250,
  maxEntries: 1,
  maxMain: 5,
  maxExposureSol: 0.25,
  haltDrawdown: 0.3,
  targetCoins: 21,
  paceSecs: 21600,
  probeSol: 0.012,
  maxProbes: 1,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125; // 95 bps protocol + 30 bps creator fallback
const FRESH_SLOTS = 750; // 5 minutes
const FRESH_MIN_RISE = 0.04;
const STALE_SLOTS = 150; // no trade for ~1 minute: tape is stale

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  exiting: boolean;
  filled: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  let peakEquity = 10;
  let halted = false;
  const keep = Math.max(p.windowSlots, p.baseSlots, p.fadeSlots) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, trades: [], entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** Breakout entry signal on a curve's tape at slot `now`. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAgeSlots) return false;
    if (t.trades.length === 0) return false;
    const lastTrade = t.trades[t.trades.length - 1]!;
    if (now - lastTrade.slot > STALE_SLOTS) return false;
    const from = now - p.windowSlots;
    const mid = now - p.windowSlots / 2;
    const baseFrom = now - p.baseSlots;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let basePrice = -1;
    let high = 0;
    let last = 0;
    let priceFresh = -1;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot > baseFrom && basePrice < 0) basePrice = tr.price;
      if (tr.slot <= now - FRESH_SLOTS) priceFresh = tr.price;
      if (tr.slot <= from) continue;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    if (buySol - sellSol < p.minNetSol) return false;
    if (basePrice <= 0 || last <= 0) return false;
    const impulse = last / basePrice - 1;
    if (impulse < p.minImpulse || impulse > p.maxImpulse) return false;
    if (priceFresh <= 0 || last / priceFresh - 1 < FRESH_MIN_RISE) return false;
    if (last < high * p.nearHigh) return false;
    if (netNew <= 0 || netNew < p.accel * netOld) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  /** Close value of a position in SOL, curve fee and one tx fee deducted. */
  const closeValue = (state: BotState, marks: Map<Pubkey, { virtual_quote_reserves: string; virtual_token_reserves: string }>, mint: Pubkey, tx: number): number | null => {
    const pos = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (pos === undefined || curve === undefined || curve.complete) return null;
    const mk = marks.get(mint);
    const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
    const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
    const tokens = Number(pos.token_amount);
    return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) myCoins.add(f.mint);
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint).created = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          traded.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      const sellPending = new Set<Pubkey>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
        if (po.order.side === 'sell') sellPending.add(po.order.mint);
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Equity tracking + drawdown halt (entries only; exits still run).
      let equity = Number(state.cash) / LAMPORTS;
      for (const mint of state.positions.keys()) {
        const v = closeValue(state, marks, mint, tx);
        if (v !== null && v > 0) equity += v;
      }
      if (equity > peakEquity) peakEquity = equity;
      if (!halted && peakEquity > 0 && equity < peakEquity * (1 - p.haltDrawdown)) halted = true;

      // Exits first: take-profit, stop-loss, trailing stop, fade, time stop.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        const value = closeValue(state, marks, mint, tx);
        if (value === null) continue;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        let exit = h.exiting;
        const t = tapeOf(mint);
        if (!exit && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value < h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && flow(t, now, p.fadeSlots) < -p.fadeNetSol) exit = true;
        if (!exit && now - h.opened > p.maxHoldSlots && value < cost * (1 + p.holdIfUp)) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (sellPending.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Entries: one fixed-size buy per qualifying curve, while not halted.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size;
      let exposure = 0;
      for (const [mint, h] of held) {
        exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      if (!halted) {
        for (const mint of traded) {
          if (orders.length >= cap) break;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint)) continue;
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          const t = tapes.get(mint)!;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldownSlots) continue;
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
          if (!entrySignal(t, now, rqSol)) continue;
          const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
          let amount = Math.min(capSol, p.stakeSol, p.maxExposureSol - exposure);
          if (amount > free - tx) amount = free - tx;
          if (amount < p.minBuySol) continue;
          orders.push({
            side: 'buy',
            mint,
            quote_lamports: BigInt(Math.floor(amount * LAMPORTS)),
            max_slippage_bps: p.buySlipBps,
          });
          free -= amount + tx;
          exposure += amount;
          held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false });
          t.entries++;
          slotsLeft--;
          mainLeft--;
        }
      }

      // Guardrail pacing: probe when distinct coins lag the linear pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        if (myCoins.size < Math.ceil(p.targetCoins * pace)) {
          const minRq = p.probeSol * 150;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq) continue;
            const pt = tapes.get(mint);
            if (pt === undefined || pt.trades.length === 0) continue;
            if (!pt.trades[pt.trades.length - 1]!.buy) continue;
            if (flow(pt, now, FRESH_SLOTS) < 0) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)),
              max_slippage_bps: p.buySlipBps,
            });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
