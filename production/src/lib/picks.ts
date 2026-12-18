import { tt } from "@/lib/i18n"; /*
 * The daily picks job (aitrader/picks.py) as served by GET /api/picks. Suggestions only: nothing is traded.
 */

export type Horizon = "today" | "swing" | "long";
export type Evidence = "edge" | "thin" | "nifty" | "screen";

export interface Why {
  points: number;
  label: string;
  evidence: Evidence | null;
}

export interface Pick {
  sym: string;
  name: string;
  industry: string;
  close: number;
  horizon: Horizon;
  score: number;
  evidence: Evidence | null;
  why: Why[];
  actionable?: boolean;
  /** today only: beyond the tested 3 trades a day; shown for information, not part of the rule */
  extra?: boolean;
  rsi?: { m: number | null; w: number | null; d: number | null };
  lows?: { lows: number[]; now: number; rise: number; rising: boolean } | null;
  vs200?: number | null;
  hi52?: number | null;
  plan?: {
    side?: string;
    entry?: number;
    stop?: number;
    target?: number;
    qty?: number;
    max_loss?: number;
    state?: string;
    status?: string;
    sell_below?: number | null;
    exit_rule?: string;
  };
}

export interface IndexView {
  name: string;
  symbol: string;
  kind: "market" | "sector";
  asof: string;
  close: number;
  chg: number | null;
  chg_1m: number | null;
  chg_3m: number | null;
  vs200: number;
  golden: boolean;
  trend: "up" | "down" | "mixed";
  rsi: { m: number; w: number; d: number };
  lows: { lows: number[]; now: number; rise: number; rising: boolean } | null;
  wlows: { lows: number[]; now: number; rise: number; rising: boolean } | null;
  rsidiv?: string | null;   // removed 18 Dec 2026
  signals: string[];
}

export interface PickDay {
  indices?: IndexView[];
  date: string;
  asof?: string;
  built?: string;
  board_built?: string;
  today_built?: string;
  today_info?: {
    day?: string;
    as_of?: string;
    passed?: number;
    market_open?: boolean;
  };
  today?: Pick[];
  swing?: Pick[];
  long?: Pick[];
}

export interface RecordRow {
  day: string;
  horizon: "swing" | "long";
  sym: string;
  score: number;
  from: number;
  now: number;
  ret: number;
  nifty: number | null;
  vs_nifty: number | null;
}

export interface PicksResponse {
  ok: boolean;
  status: string;
  error: string | null;
  days: string[];
  picks: PickDay | null;
  evidence: Record<Evidence, string>;
  record: {
    summary: {
      swing: {
        picks: number;
        avg: number | null;
        won: number | null;
        vs_nifty: number | null;
      };
      long: {
        picks: number;
        avg: number | null;
        won: number | null;
        vs_nifty: number | null;
      };
      today: { picks: number; targets: number; stops: number };
    };
    rows: RecordRow[];
    today: { day: string; sym: string; state: string; status: string }[];
  };
  portfolio?: Portfolio | null;
  intraday?: Intraday5;
  intraday_rvol2?: Intraday5;
  /** ORB · RVOL ≥ 2 · Rotation (aitrader/rotate5.py) */
  intraday_rot?: Intraday5;
  /** Gap-up sell · weak close (aitrader/gapsell5.py): judged at the close, sold at the next open */
  gapsell?: Intraday5;
  /** the RSI Reversal intraday paper book (aitrader/srsi5.py) */
  srsi?: Intraday5;
  gfs15?: Gfs5;   // the MTF Pullback book: no longer sent (removed 18 Dec 2026)
}

/** The MTF Pullback paper portfolio (aitrader/gfs5.py): board buy signals, 5 slots, daily RSI > 60 exit or a 20% stop. */
export interface Gfs5 {
  capital: number;
  started: string | null;
  value: number;
  cash: number;
  ret: number;
  asof: string | null;
  updated: string | null;
  positions: {
    sym: string;
    qty: number;
    entry: number;
    since: string;
    at: string | null;
    price: number;
    value: number;
    ret: number;
    stop: number;
  }[];
  closed: {
    sym: string;
    qty: number;
    entry: number;
    since: string;
    exit: number;
    out: string;
    at?: string | null;
    why: string;
    ret: number;
    pnl: number;
  }[];
  trades: number;
  win: number | null;
  realised: number;
  skipped: number;
  rule: string;
}

/** The 5-a-day intraday paper portfolio (aitrader/intraday5.py): ORB candidate rules on a ₹2L purse, booked after each close. */
export interface IntradayTrade {
  sym: string;
  side: "LONG" | "SHORT";
  rvol: number | null;
  qty: number;
  /** HH:MM of the 5-minute candle the entry / exit happened in (booked since 9 Dec 2026) */
  in_at?: string;
  out_at?: string;
  entry: number;
  exit: number;
  stop?: number;
  target?: number | null;
  why: string;
  /** the breakeven book (aitrader/intraday5.py BOOKS["orb5be"]) */
  be_at?: string | null;
  base_exit?: number;
  base_why?: string;
  base_out_at?: string;
  base_net?: number;
  effect?: number;
  r: number;
  gross: number;
  charges: number;
  net: number;
}
export interface Intraday5 {
  capital: number;
  started: string | null;
  equity: number;
  ret: number;
  days_traded: number;
  trades: number;
  win: number | null;
  avg_r: number | null;
  charges: number;
  max_dd: number;
  recent: {
    day: string;
    candidates: number;
    picked: string[];
    trades: IntradayTrade[];
    net: number;
    equity: number;
  }[];
  today: {
    day: string;
    as_of: string;
    plans: {
      symbol: string;
      side: string;
      entry: number;
      stop: number;
      target: number;
      state: string;
      status: string;
      rvol: number;
      be_at?: string;
      /** the last price the server saw for it (live plans) */
      price?: number | null;
    }[];
    /** the book's 5 as ranked by opening-range RVOL, fixed at the first run after 09:30 */
    list?: { rank: number; symbol: string; rvol: number; atr_pct: number; or_color: string | null }[];
    /** loud only after 09:30 (pass on today's volume so far, not on the opening range's): shown, never traded */
    late?: { symbol: string; rvol: number; side: string; price: number | null; status: string }[];
    /** NIFTY ORB: the day's state before an entry, and its opening range */
    status?: string;
    range?: { hi?: number; lo?: number; range_pct?: number };
  } | null;
  updated: string | null;
  rule: string;
  label?: string;
  backtest?: string;
  /** the Rotation book: the day's swaps and the best waiting stocks at the latest check */
  swaps?: {
    at: string;
    out: string | null;
    out_score: number | null;
    in: string;
    in_score: number;
  }[];
  bench?: { symbol: string; score: number; rvol: number; at: string }[];
  /** the order book (ORB · RVOL ≥ 2): its latest day's entries and exits as they happened, oldest first */
  orders?: BookOrder[] | null;
  /** the Gap-up sell book (aitrader/gapsell5.py): the stocks to sell at the next open if they gap up, judged at a close */
  watch?: GapWatch | null;
  /** the breakeven book: its R and the summed effect of the breakeven against the live exit */
  be_r?: number | null;
  effect?: number | null;
}

/** The Gap-up sell book's watch list: day `from`'s weak closes on heavy volume, sold the next session if they open above `trigger`. */
export interface GapWatch {
  from: string;
  built?: string;
  rows: {
    symbol: string;
    close: number;
    clv: number;
    rvol: number;
    atr_pct: number;
    trigger: number;
  }[];
}

/** One order of a paper book's order book (aitrader/intraday5.py record_orders; table paper_book_orders). */
export interface BookOrder {
  book: string;
  day: string;
  sym: string;
  kind: "ENTRY" | "EXIT";
  side: "BUY" | "SELL";
  trade: "LONG" | "SHORT";
  /** the 5-minute candle it filled in (IST) */
  at: string;
  price: number;
  qty: number;
  stop: number;
  target: number | null;
  rvol: number | null;
  reason?: string;
  r?: number;
  net?: number;
  /** when a run first saw it (ISO, IST) */
  seen_at: string;
}

/** The monthly 5-stock paper portfolio (aitrader/portfolio5.py): ₹2L, rebalanced at the first close of each month. */
export interface Portfolio {
  capital: number;
  started: string;
  value: number;
  cash: number;
  ret: number;
  nifty_ret: number | null;
  asof: string | null;
  updated: string | null;
  positions: {
    sym: string;
    qty: number;
    entry: number;
    since: string;
    price: number;
    value: number;
    weight: number | null;
    ret: number;
  }[];
  month: {
    month: string;
    start_value: number;
    ret: number;
    nifty_ret: number | null;
  } | null;
  months: {
    month: string;
    start_value: number;
    end_value: number;
    ret: number;
    nifty_ret: number | null;
    picks: string[];
  }[];
  trades: {
    asof: string;
    sold: {
      sym: string;
      qty: number;
      entry: number;
      exit: number;
      since: string;
      out?: string;
      ret: number;
      pnl?: number;
    }[];
    bought: { sym: string; qty: number; price: number }[];
  }[];
  rule: string;
}

export const HORIZON: Record<
  Horizon,
  { title: string; sub: string; empty: string }
> = {
  today: {
    title: tt("Today"),
    sub: tt(
      "Intraday · ORB candidate rules (RVOL ≥ 5, ATR 2.5–6%) · the best 3 a day, buys and sells together",
    ),
    empty: tt(
      "No ORB plan yet. The list fills after the opening range, from 09:35 on trading days.",
    ),
  },
  swing: {
    title: tt("Short term"),
    sub: tt("Days to weeks · MTF pullback rules and your RSI screen"),
    empty: tt(
      "No stock meets the short-term rules today. Doing nothing is also a position.",
    ),
  },
  long: {
    title: tt("Longer term"),
    sub: tt("Weeks to months · weekly pull-back in a monthly up-trend"),
    empty: tt("No stock meets the long-term rules today."),
  },
};

export const EVIDENCE_LABEL: Record<Evidence, { short: string; cls: string }> =
  {
    edge: { short: tt("Tested edge"), cls: "bg-olive/25 ring-1 ring-olive" },
    thin: { short: tt("Thin edge"), cls: "bg-mustard/30 ring-1 ring-mustard" },
    nifty: { short: tt("Beat NIFTY"), cls: "bg-tan/40 ring-1 ring-tan" },
    screen: {
      short: tt("Untested screen"),
      cls: "border border-dashed border-[var(--outline)] bg-card",
    },
  };

/** GET /api/lab (aitrader/lab.py): paper experiments kept apart from the Watchlist. */
export interface LabResponse {
  ok: boolean;
  breakeven?: Intraday5;
  /** the same with the ORB · RVOL ≥ 2 trades (aitrader/intraday5.py LAB_BOOKS["orb2be"]) */
  breakeven2?: Intraday5;
  nifty_orb?: Intraday5;
  errors?: Record<string, string>;
  updated?: string | null;
}
