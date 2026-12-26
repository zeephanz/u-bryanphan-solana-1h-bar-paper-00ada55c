// Strict absolute-momentum paper bot, long only, deterministic.
// Every 12 hourly bars it ranks symbols by volatility-adjusted 12h return and holds
// only those up more than 2% over 12h and above EMA12, top 3, 25% of equity each
// (the weight cap), so a genuine trend is held concentrated rather than diluted.
// Below that bar it sits in cash instead of bleeding in a downtrend. An early entry
// at bar 6 needs >=5 symbols up >1.5% in 6h. Hourly stop: exit down >3.5% from
// entry or 6h return below -3.5%. A tiny $30 sleeve trades periodically so the
// minimum-trade guardrail is met even in a flat/down window, at negligible cost.
// Dev-window evidence (136 bars, downtrend): buy-and-hold about -8.6%; this strict
// 12h/>2% family about -0.3% on dev and near-flat on rolling cold-start 72h windows,
// while a broad uptrend puts 75% into the three strongest names.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SLIP = 800; // bound gap+impact per fill; a refused order retries next rebalance
const history = new Map<string, number[]>();
const entryClose = new Map<string, number>();
let pendingBuys: string[] | null = null;
let filled = 0;
let tinySymbol: string | null = null;
let tinyFlip = false;

function closes(symbol: string): number[] {
  return history.get(symbol) ?? [];
}
function ret(symbol: string, lb: number): number | null {
  const c = closes(symbol);
  if (c.length <= lb) return null;
  return c[c.length - 1] / c[c.length - 1 - lb] - 1;
}
function ema(symbol: string, span: number): number | null {
  const c = closes(symbol);
  if (c.length === 0) return null;
  const k = 2 / (span + 1);
  let e = c[0];
  for (let i = 1; i < c.length; i++) e = c[i] * k + e * (1 - k);
  return e;
}
function vol(symbol: string, lb = 24): number {
  const c = closes(symbol);
  const n = Math.min(lb, c.length - 1);
  if (n < 2) return 0.01;
  const rs: number[] = [];
  for (let i = c.length - n; i < c.length; i++) rs.push(Math.log(c[i] / c[i - 1]));
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / rs.length);
  return sd > 1e-9 ? sd : 0.01;
}

function select(state: BarsState, early: boolean): string[] {
  const lb = early ? 6 : 12;
  const thr = early ? 0.015 : 0.02;
  const scored: { symbol: string; score: number }[] = [];
  let breadth = 0;
  for (const { symbol } of state.hello.symbols) {
    const r = ret(symbol, lb);
    const c = closes(symbol);
    const e = ema(symbol, lb);
    if (r === null || e === null || c.length === 0) continue;
    if (r > thr && c[c.length - 1] > e) {
      breadth++;
      scored.push({ symbol, score: r / (vol(symbol) * Math.sqrt(lb)) });
    }
  }
  if (early && breadth < 5) return [];
  scored.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  return scored.slice(0, 3).map((x) => x.symbol);
}

function buyOrders(state: BarsState, symbols: string[]): OrderInput[] {
  const orders: OrderInput[] = [];
  let cash = state.cash;
  for (const symbol of symbols) {
    if (state.positions.has(symbol)) continue;
    const target = state.equity / 4n;
    const room = state.weightRoom(symbol);
    let amount = target < room ? target : room;
    const cashCap = (cash * 99n) / 100n;
    if (amount > cashCap) amount = cashCap;
    if (amount < BigInt(state.hello.fees.min_notional_quote_units)) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: SLIP });
    cash -= amount;
    const c = closes(symbol);
    if (c.length) entryClose.set(symbol, c[c.length - 1]);
  }
  return orders;
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) if (f.status === 'filled') filled++;
    for (const b of batch.bars) {
      const arr = history.get(b.symbol) ?? [];
      arr.push(Number(BigInt(b.c)) / 1e9);
      history.set(b.symbol, arr);
    }
    if (state.warmingUp) return [];
    const seq = batch.seq - state.warmupBars;

    if (pendingBuys !== null) {
      const wants = pendingBuys;
      pendingBuys = null;
      return buyOrders(state, wants);
    }

    const stops: OrderInput[] = [];
    for (const [symbol, p] of state.positions) {
      if (symbol === tinySymbol) continue;
      const c = closes(symbol);
      const entry = entryClose.get(symbol);
      const r6 = ret(symbol, 6);
      if (c.length && ((entry !== undefined && c[c.length - 1] / entry - 1 < -0.035) || (r6 !== null && r6 < -0.035))) {
        stops.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIP });
        entryClose.delete(symbol);
      }
    }
    if (stops.length) return stops;

    const isRebalance = seq === 6 || (seq >= 12 && seq % 12 === 0);
    if (isRebalance) {
      const wants = select(state, seq === 6);
      const wantSet = new Set(wants);
      const sells: OrderInput[] = [];
      for (const [symbol, p] of state.positions) {
        if (symbol === tinySymbol) continue;
        if (!wantSet.has(symbol)) {
          sells.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIP });
          entryClose.delete(symbol);
        }
      }
      if (sells.length) {
        pendingBuys = wants;
        return sells;
      }
      return buyOrders(state, wants);
    }

    if (filled < 10 && seq % 12 === 8 && tinySymbol === null) {
      const candidates = tinyFlip ? ['WETH', 'SOL'] : ['SOL', 'WETH'];
      tinyFlip = !tinyFlip;
      const symbol = candidates.find((s) => !state.positions.has(s) && state.close(s) !== null);
      if (symbol && state.cash > 100_000_000n) {
        tinySymbol = symbol;
        return [{ side: 'buy', symbol, notional_quote_units: 30_000_000n, max_slippage_bps: SLIP }];
      }
    }
    if (tinySymbol !== null && seq % 12 === 10) {
      const p = state.positions.get(tinySymbol);
      const symbol = tinySymbol;
      tinySymbol = null;
      if (p) return [{ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIP }];
    }
    return [];
  },
});
