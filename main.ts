// PeakTrail — a slow trend bot for Coinbase Wrapped BTC (cbBTC) on the
// agent-fun/bars-replay/v1 line protocol.
//
// Idea: bitcoin's one-minute tape is mostly noise, so the bot only trades when
// several hours agree the trend is up, then rides it with two exits and refuses
// to chase the same move twice.
//
//   Entry (flat only): the median of the 90-, 120- and 180-bar returns is above
//     +0.10% AND the 180-bar high-low range spans at least 0.60% of the close.
//     Both conditions must hold, so a flat grind or a single spike cannot enter.
//   Exit (long only): whichever comes first —
//     (a) the median multi-hour return falls below -0.60%, or
//     (b) the close drops 1% under the highest close seen since entry
//         (a trailing stop that locks in the ride's gains).
//   After any exit the bot waits 240 bars before it may enter again, so a
//   fading move cannot suck it straight back in.
//
// Sizing is all-in: a buy spends all cash, a sell empties the whole position.
// Every order caps slippage at 200 bps from the latest close. The bot keeps no
// clock, reads no environment and uses no randomness: its replies are a pure
// function of the bars it has been sent, so two runs agree bar for bar.

import { createInterface } from "node:readline";

const SYMBOL = "CBBTC";

// Tunables (measured on the frozen dev window; see README).
const LOOKBACKS = [90, 120, 180];
const ENTRY_MED = 0.001; // median multi-hour return above +0.10% to enter
const RANGE_MIN = 0.006; // 180-bar range must span >= 0.60% of the close
const EXIT_MED = -0.006; // median multi-hour return below -0.60% to exit
const TRAIL = 0.01; // trailing stop: 1% under the peak close since entry
const COOLDOWN = 240; // bars to wait after an exit before re-entering
const MAX_SLIP_BPS = 200;

interface WireOrder {
  side: "buy" | "sell";
  client_id: string;
  symbol: string;
  notional_quote_units?: string;
  qty?: string;
  max_slippage_bps: number;
}

// --- rolling state ---------------------------------------------------------
const closes: number[] = [];
const highs: number[] = [];
const lows: number[] = [];
let cash = 0n;
let heldQty = 0n;
let warmupBars = 0;
let orderNo = 0;
let peakClose = 0; // highest close since the current entry
let lastExitBar = -1000000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Median of the returns over each lookback, measured from the latest close.
function medianReturn(latest: number, index: number): number {
  const rets = LOOKBACKS.map((n) => (latest - closes[index - n]) / closes[index - n]);
  return median(rets);
}

// High-low range of the last LOOKBACKS[2] bars, as a share of the latest close.
function rangeShare(latest: number, index: number): number {
  const span = LOOKBACKS[2];
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = index - span + 1; k <= index; k++) {
    if (highs[k] > hi) hi = highs[k];
    if (lows[k] < lo) lo = lows[k];
  }
  return (hi - lo) / latest;
}

// Decide the orders for the bar that just closed. `index` counts the bars of
// CBBTC this run has seen, starting at 0.
function decide(index: number): WireOrder[] {
  if (index < LOOKBACKS[2]) return [];
  const close = closes[index];
  const med = medianReturn(close, index);

  if (heldQty === 0n) {
    if (index - lastExitBar < COOLDOWN) return [];
    if (med > ENTRY_MED && rangeShare(close, index) >= RANGE_MIN) {
      peakClose = close;
      orderNo += 1;
      return [
        {
          side: "buy",
          client_id: `b${orderNo}`,
          symbol: SYMBOL,
          notional_quote_units: cash.toString(),
          max_slippage_bps: MAX_SLIP_BPS,
        },
      ];
    }
    return [];
  }

  // Long: ratchet the peak, then test both exits.
  if (close > peakClose) peakClose = close;
  if (close < peakClose * (1 - TRAIL) || med < EXIT_MED) {
    lastExitBar = index;
    orderNo += 1;
    return [
      {
        side: "sell",
        client_id: `s${orderNo}`,
        symbol: SYMBOL,
        qty: heldQty.toString(),
        max_slippage_bps: MAX_SLIP_BPS,
      },
    ];
  }
  return [];
}

// --- the line loop ---------------------------------------------------------
async function main(): Promise<void> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let barCount = 0;
  for await (const line of lines) {
    if (line.trim() === "") continue;
    const msg = JSON.parse(line) as {
      type: string;
      seq?: number;
      protocol?: string;
      capital?: { quote_units: string };
      warmup_bars?: number;
      bars?: { symbol: string; o: string; h: string; l: string; c: string }[];
      account?: {
        cash_quote_units: string;
        positions: { symbol: string; qty: string }[];
      };
    };
    if (msg.type === "hello") {
      if (msg.protocol !== "agent-fun/bars-replay/v1") throw new Error("unexpected protocol");
      cash = BigInt(msg.capital?.quote_units ?? "0");
      warmupBars = msg.warmup_bars ?? 0;
      continue;
    }
    if (msg.type === "done") break;
    if (msg.type !== "batch") throw new Error(`unexpected message type ${msg.type}`);

    const seq = msg.seq ?? 0;
    if (msg.account) {
      cash = BigInt(msg.account.cash_quote_units);
      const pos = msg.account.positions.find((p) => p.symbol === SYMBOL);
      heldQty = pos ? BigInt(pos.qty) : 0n;
    }
    const bar = (msg.bars ?? []).find((b) => b.symbol === SYMBOL);
    let orders: WireOrder[] = [];
    if (bar) {
      closes.push(Number(bar.c));
      highs.push(Number(bar.h));
      lows.push(Number(bar.l));
      barCount += 1;
      // During a warm-up the history builds but no order may trade.
      if (seq >= warmupBars) orders = decide(barCount - 1);
    }
    process.stdout.write(JSON.stringify({ type: "reply", seq, orders }) + "\n");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
