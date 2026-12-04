# AITrader

Paper-only research platform for Indian equities: scanners, backtests and a daily picks agent. It never places orders.

| Folder | What | Run |
|---|---|---|
| `server/` | The backend: the `aitrader` Python package, its tests, `data/` (candles), `runs/` (results, paper journal, daily picks), `config*.toml`, `.env` | `cd server && uv sync --extra groww --extra dev && uv run aitrader scan rsidiv --no-open` (http://127.0.0.1:8766) |
| `production/` | The web app (React, Vite, TypeScript, Tailwind, shadcn/ui) | `cd production && npm install && npm run dev` (http://localhost:5173, `/api` proxied to the server) |

Start the server from inside `server/`: the code finds `.env`, `config.toml`, `data/` and `runs/` relative to the folder it runs in.

Docs: [ROADMAP.md](ROADMAP.md) (what to do next and the strategy scorecard), [SYLLABUS.md](SYLLABUS.md), [STRATEGIES.md](STRATEGIES.md),
[server/README.md](server/README.md) (every command), [production/README.md](production/README.md) (pages and data sources).
