"""Build the swing simulator page: every daily bar plus what the detector knew on each day."""
from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

import pandas as pd

from . import ema_cross, rsi_ma
from .swing import SwingConfig, SwingDetector, backtest
from .web import render


def _r(x, d=2):
    return None if x is None or pd.isna(x) else round(float(x), d)


def _timeline(df: pd.DataFrame, cfg: SwingConfig, vix) -> dict:
    """Pivots, setups (with how each ended) and trades for one pivot size, as bar indices."""
    det = SwingDetector(cfg)
    pos = {d: i for i, d in enumerate(df.index.date)}
    pivots, setups, rsi, avgv = [], [], [], []
    cur = None                                         # the setup dict currently armed
    n_lows = 0
    for i, (d, r) in enumerate(df.iterrows()):
        st = det.update(d.date(), r.open, r.high, r.low, r.close, r.volume)
        rsi.append(_r(st.rsi))
        avgv.append(_r(st.avg_volume, 0))
        if len(det.lows) > n_lows:                      # a swing low was confirmed today
            p = det.lows[-1]
            pivots.append({"i": p.i, "c": i, "p": _r(p.price), "r": _r(p.rsi, 1)})
            n_lows = len(det.lows)
        live = st.setups.get("CE")
        sig = st.signal if st.signal and st.signal.side == "CE" else None
        new_obj = sig.setup if sig else live
        if new_obj is not None and (cur is None or cur["obj"] is not new_obj):
            if cur is not None and cur["e"] is None:
                cur["e"], cur["out"] = i, "replaced"
            s = new_obj
            cur = {"obj": s, "a": s.armed_at, "e": None, "out": None,
                   "p1": {"i": s.p1.i, "p": _r(s.p1.price), "r": _r(s.p1.rsi, 1)},
                   "p2": {"i": s.p2.i, "p": _r(s.p2.price), "r": _r(s.p2.rsi, 1)},
                   "neck": _r(s.neckline)}
            setups.append(cur)
        if cur is not None and cur["e"] is None:
            if sig:
                cur["e"], cur["out"] = i, "trigger"
            elif live is None:
                cur["e"] = i
                cur["out"] = "broken" if r.close < cur["p2"]["p"] else "expired"
    for s in setups:
        s.pop("obj")
    trades, _ = backtest(df, cfg, vix)
    tr = [{"sig": pos[t.signal_day], "in": pos[t.entry_day], "out": pos[t.exit_day], "entry": t.entry,
           "exit": t.exit, "stop": t.stop, "target": t.target, "reason": t.reason, "ret": t.ret_pct,
           "r": t.r_mult, "opt": t.opt_net, "days": t.days} for t in trades]
    return {"pivots": pivots, "setups": setups, "trades": tr, "rsi": rsi, "avgv": avgv}


def ema_runs(df: pd.DataFrame) -> dict:
    """EMA 9/21 + RSI 50 trades for each variant, plus the two EMA lines and a compounding equity curve."""
    out = {"variants": {}}
    for sides in ("L", "LS"):
        for rsi_exit in (False, True):
            cfg = ema_cross.EmaCrossConfig(sides=sides, exit_on_rsi=rsi_exit)
            r = ema_cross.backtest(df, cfg)
            out["fast"], out["slow"] = [_r(x) for x in r["fast"]], [_r(x) for x in r["slow"]]
            out["variants"][f"{sides}-{'xr' if rsi_exit else 'x'}"] = {
                "trades": r["trades"], "eq": [_r(x, 5) for x in r["equity"]]}
    out["cfg"] = {k: v for k, v in ema_cross.EmaCrossConfig().__dict__.items()}
    return out


def golden_runs(df: pd.DataFrame) -> dict | None:
    """Golden cross (SMA 50/200, long only) in the same shape as ``ema_runs``; None with under ~1 year of data."""
    if len(df) < ema_cross.GOLDEN.slow + 20:
        return None
    r = ema_cross.backtest(df, ema_cross.GOLDEN)
    return {"fast": [_r(x) for x in r["fast"]], "slow": [_r(x) for x in r["slow"]],
            "variants": {"L-x": {"trades": r["trades"], "eq": [_r(x, 5) for x in r["equity"]]}},
            "cfg": dict(ema_cross.GOLDEN.__dict__)}


def rsima_runs(df: pd.DataFrame) -> dict:
    """RSI + smoothed MA (long only): the MA line plus trades for the two readings of the rule ("ma", "levels")."""
    out = {"variants": {}}
    for mode in ("ma", "levels"):
        cfg = rsi_ma.RsiMaConfig(mode=mode)
        r = rsi_ma.backtest(df, cfg)
        out["fast"], out["slow"] = [_r(x, 1) for x in r["rsi"]], [_r(x, 1) for x in r["ma"]]
        out["variants"][mode] = {"trades": r["trades"], "eq": [_r(x, 5) for x in r["equity"]]}
    out["cfg"] = dict(rsi_ma.RsiMaConfig().__dict__)
    return out


def build_swing_sim(df: pd.DataFrame, vix, out: str | Path, base: SwingConfig | None = None,
                    strategy: str = "swing", name: str = "NIFTY", title: str | None = None) -> Path:
    """``name`` other than NIFTY = a stock page: P&L shown for ₹30k in the shares instead of options / futures."""
    base = base or SwingConfig()
    data = {
        "name": name, "title": title or name, "stock": name != "NIFTY",
        "dates": [d.isoformat() for d in df.index.date],
        "o": [_r(x) for x in df.open], "h": [_r(x) for x in df.high],
        "l": [_r(x) for x in df.low], "c": [_r(x) for x in df.close],
        "v": [int(x) for x in df.volume],
        "cfg": {k: v for k, v in base.__dict__.items() if not isinstance(v, tuple)},
        "runs": {},
    }
    for k in (3, 5, 7):
        t = _timeline(df, replace(base, pivot=k, sides=("CE",)), vix)
        data["rsi"], data["avgv"] = t.pop("rsi"), t.pop("avgv")     # same for every pivot size
        data["runs"][str(k)] = t
    data["ema"] = ema_runs(df)
    data["golden"] = golden_runs(df)
    data["rsima"] = rsima_runs(df)
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    html = (render("swing_sim.html").replace("/*__DATA__*/null", json.dumps(data, separators=(",", ":")))
            .replace('/*__STRATEGY__*/"swing"', json.dumps(strategy if strategy in ("ema", "golden", "rsi") else "swing")))
    out.write_text(html)
    return out
