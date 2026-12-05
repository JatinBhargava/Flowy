# AITrader · production dashboard

React 19 + Vite + TypeScript, Tailwind v4, shadcn/ui (radix-nova), Motion, Recharts.
Mid-Century Modern look: cream and walnut themes, Jost (a Futura cousin) headings, outlined cards with flat
offset shadows, mustard / olive / tan ornament (starbursts, boomerangs, a sunburst dial), springy motion.
Add `?theme=walnut` or `?theme=cream` to the URL to pick a theme; the toggle remembers your choice.

```sh
npm install
npm run dev      # http://localhost:5173, /api proxied to the scanner server
npm run build    # type-check + production build into dist/
```

Pages:

| Route | Page | Data |
|---|---|---|
| `/` | Overview: paper journal, Phase 1 dial, today's five, scorecard | `/api/emascan/journal`, `/api/top` |
| `/picks` | The picks agent: today (ORB), short term (GFS + your RSI screen), longer term (RSI-Div weekly + trend), each scored by how well its rules tested; market and sector indices as a backdrop (rules untested on indices; a stock gets ±0.25 for its sector's trend, −0.5 when NIFTY 50 is in a down-trend); past days and track record vs NIFTY. Also the top block of `/` | `/api/picks`, `POST /api/picks/run` (server job `server/aitrader/picks.py`, saved in `runs/picks/`) |
| `/scanner` | ORB intraday scanner: plans, charts on click, filters, 2-year target stats | `POST /api/scan`, `/api/scanner/targets` |
| `/emascan` | EMA 5/15 + RSI scanner: signals, chart on click, session log, 1-hour backtest | `/api/emascan`, `/api/emascan/chart`, `/api/emascan/backtest` |
| `/gfs15` | GFS 15m: monthly / weekly / daily RSI setup timed by a 15-minute RSI cross; live board, 15m chart on click, backtest by group | `/api/gfs15/live` (served from the server's memory cache; refreshed in the background, no re-download after the close), `/api/gfs15/results`, `/api/emascan/chart` |
| `/rsidiv` | RSI-Divergence board: buy now / armed / holding / closed per variant, chart on click, backtest | the daily board, `/api/rsidiv/detail`, `/api/rsidiv/backtest` |
| `/analysis?sym=…` | One stock: verdict, every strategy's state, detail points, Monte Carlo range, seasonality | `/api/analyze`, `/api/symbols` |

NIFTY 50, BANK NIFTY and FIN NIFTY appear on the ORB page (opening-range plan, for reference: no volume, so not the tested rule) and pinned on the GFS 15m page (`/api/index/intraday`, `/api/index/chart`, server/aitrader/index_intraday.py); search understands BANKNIFTY / FINNIFTY / index.
Every request has a time limit: a page that waits too long says the server is busy (usually a Groww candle download) instead of spinning.
Every stock symbol links to its analysis. The daily board has no JSON route on the server: it is read once per session
from the server's `/rsidiv` page, proxied as `/__aitrader/rsidiv` (see `vite.config.ts`; ~14 MB). A JSON route
`/api/board` on the server would be used first if added. Serving `dist/` elsewhere needs the same two proxies
(`/api` and `/__aitrader`).

The ORB scanner opens on the Phase 1 candidate rules
(RVOL ≥ 5, ATR 2.5–6%, top 3); every plan card shows ₹ at target and at stop after charges (same formula as
`server/aitrader/scan_backtest.py`) and warns when charges take ≥ 25% of the 2R gain.

Data comes from the local scanner server (`cd ../server && uv run aitrader scan rsidiv --no-open`, http://127.0.0.1:8766):

| Panel | Endpoint | Refresh |
|---|---|---|
| Headline numbers, journal chart, trades, by-setup bars | `/api/emascan/journal` | 30 s |
| Today's five (buy / sell) | `/api/top` | 5 min |
| Price date in the header | `/api/signals/status` | 30 s |
| ORB scanner page (`/scanner`): plans, candles, who is in play | `POST /api/scan` | on open and on settings change (cached candles, seconds); **Refresh candles** and the 5-min auto-refresh in market hours fetch new ones (Groww ≈ 2 min) |
| ORB scanner page: how these rules did over 2 years | `/api/scanner/targets` | built once per rule set (~1 min), then cached by the server |

The Phase 1 dial and the strategy scorecard are copied from `../ROADMAP.md`
(`src/components/dash/phase.tsx`, `scorecard.tsx`): edit them there when the roadmap changes.

Chart colours (validated for colour-blind separation and contrast on both surfaces):
gain = peacock teal `#00869E` / `#1FA8B3`, loss = burnt orange `#C14A12` / `#E57A3C` (light / dark).
Mustard, olive and tan are ornament only and never carry data. Numbers stay in ink;
a small coloured arrow carries the direction. Motion respects the OS "reduce motion" setting.

## Languages (English · हिंदी · Hinglish)

The switch in the header (EN | हिं | Hinglish) saves the choice in the browser and reloads the page.
Every fixed text goes through `tt("English text")` from `src/lib/i18n.ts`; the English text is the key, and
`src/lib/i18n-hi.ts` / `src/lib/i18n-hinglish.ts` hold the translations (a missing key shows in English).
Text with numbers uses placeholders: `tt("{0} stocks shown", { 0: n })`, so a translation can move them.
Trading words (RSI, EMA, ORB, RVOL, ATR, F&O, stop-loss, target) stay in English in both.
Text made by the server (plan statuses, reasons, warnings, rule descriptions) is still English.
New UI text: wrap it in `tt()` and add the translation to both files.
