"""The learning loop: the scores (small lesson after each signal), the weekly rule proposal, the exam, and the risk guard
that learning can never change (README.md). Pure functions and small classes, no I/O but load()/save().

A journal entry is a dict: {"day": "YYYY-MM-DD", "at": "HH:MM", "source": "orb5" | "rsi60", "traits": [core traits],
"cands": [candidate indicator traits], "r": float (what it made, or would have made, in R after costs), "taken": bool}.

Each source has its own scores and its own rules: a breakout and an RSI 60 signal are different trades.

Three kinds of rule change, each with more proof needed than the one before:
    source     switch a whole source off (below −0.15R), or on       48 signals, exam +1R; on needs +0.05R a signal
               (a watched source, or one switched off, earns its way in)
    trait      stop (or start again) taking a core trait            24 signals, exam +1R
    indicator  use a candidate indicator: stop taking its bad side  40 signals, exam +2R and better in both halves;
                                                                    one a week at most, three in use at most
    retire     stop using an indicator that no longer loses         40 signals, exam +1R
"""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .traits import CANDIDATES, NAMES, SOURCES, TRAITS

STEP = 0.03          # the most one signal can move a score (user's plan: "one trade can only move it a little")
RATE = 0.02          # how far toward the result each signal moves the scores, before the STEP cap
CAP = 0.6            # scores stay within ±CAP
WINDOW = 40          # the weekly proposal reads the last WINDOW trading days
MIN_N = 24           # signals a core trait needs in the window before its rule can change
MIN_N_SOURCE = 48    # signals a source needs before it can be switched off or on
MIN_N_NEW = 40       # signals a candidate indicator needs before it can be used
STOP_AT = -0.15      # stop taking what averages below this (R a signal, after costs)
START_AT = 0.05      # a watched source is switched on only when it averages at least this (a real edge after costs)
WATCHED: set[str] = set()   # sources that start in watch mode: journaled with what they would have made, not traded. RSI 60 was one to
                     # 2 Jan 2027, when the owner switched it on for paper (panda.LEAST)
BETTER_BY = 0.20     # a candidate's side must also average this much worse than the source's other signals
MARGIN = 1.0         # new rules must make this many R more than the old ones in the exam
MARGIN_NEW = 2.0     # ... and this many for a new indicator, and do better in both halves of the exam days
MAX_INDICATORS = 3   # candidate indicators in use at once (fewer rules, less to overfit)
NEVER_RULED = {"results"}   # the News step skips results days; the rules never need to


@dataclass
class Scores:
    """The analyst's score for one source: the expected R of a signal = what its average signal makes + what each of
    its traits adds. Only the traits in use are scored: the core ones, and a candidate once the rules use it."""
    g: float = 0.0
    w: dict[str, float] = field(default_factory=dict)

    def expect(self, traits: list[str]) -> float:
        return self.g + sum(self.w.get(t, 0.0) for t in traits)

    def nudge(self, traits: list[str], r: float) -> float:
        """The small lesson: move the score of signals like this one toward the result by at most STEP in all, shared
        by the average and each of the signal's traits (so one signal can't swing a score far). Taken and skipped
        signals both teach (a skipped one with what it would have made). Returns how far the score moved."""
        d = max(-STEP, min(STEP, RATE * (r - self.expect(traits))))
        share = d / (len(traits) + 1)
        self.g = max(-CAP, min(CAP, self.g + share))
        for t in traits:
            self.w[t] = max(-CAP, min(CAP, self.w.get(t, 0.0) + share))
        return d


@dataclass
class Rules:
    """What the agent takes from one source. Changed only by a proposal that passed the exam."""
    v: int = 1
    on: bool = True                                   # the source is traded at all
    stop: list[str] = field(default_factory=list)    # traits it doesn't take (core, or a candidate's bad side)
    min_score: float = -0.10                         # the score a signal needs

    def uses(self) -> list[str]:
        """The candidate indicators these rules use."""
        return sorted(t for t in self.stop if t.startswith("x:"))       # every candidate indicator is named "x:..."

    def why_not(self, traits: list[str], score: float) -> str | None:
        """None if the rules take it, else the reason they don't. ``traits`` = core + the candidates of the signal."""
        if not self.on:
            return "this source is off"
        for t in traits:
            if t in self.stop:
                return f'the rules skip "{NAMES.get(t, t)}"'
        if score < self.min_score:
            return f"score {score:.2f} under {self.min_score:.2f}"
        return None


def scored(e: dict, rules: Rules) -> list[str]:
    """The traits of a journal entry that the score and the rules look at: core, plus the candidates in use."""
    used = set(rules.uses())
    return e["traits"] + [t for t in e.get("cands", []) if t in used]


@dataclass(frozen=True)
class Guard:
    """The risk guard: fixed. Learning never changes these (frozen on purpose). ``apart``: each source has its own count and day's R
    (the stock agent, since RSI 60 trades too: its many signals would take every place of the breakouts); else all share them."""
    max_trades: int = 3
    stop_day_r: float = -2.0
    apart: bool = False

    def day(self, entries: list[dict], rules: dict[str, Rules], scores: dict[str, Scores]) -> float:
        """What one day makes under these rules: its signals in time order, results days skipped (the News step)."""
        n: dict[str, int] = {}
        tot: dict[str, float] = {}
        for e in sorted(entries, key=lambda x: x.get("at", "")):
            src = e.get("source", "orb5")
            k = src if self.apart else ""
            if n.get(k, 0) >= self.max_trades or tot.get(k, 0.0) <= self.stop_day_r:
                continue
            ru, sc = rules.get(src, Rules()), scores.get(src, Scores())
            t = scored(e, ru)
            if "results" in e["traits"] or ru.why_not(t, sc.expect(t)):
                continue
            n[k] = n.get(k, 0) + 1
            tot[k] = tot.get(k, 0.0) + e["r"]
        return sum(tot.values())


def _stats(entries: list[dict], key) -> dict[str, tuple[int, float]]:
    acc: dict[str, tuple[int, float]] = {}
    for e in entries:
        for t in key(e):
            n, s = acc.get(t, (0, 0.0))
            acc[t] = (n + 1, s + e["r"])
    return {t: (n, s / n) for t, (n, s) in acc.items()}


@dataclass
class Proposal:
    source: str
    kind: str            # "source", "trait", "indicator" (a new one: the stricter exam) or "retire" (stop using one)
    rules: Rules
    why: str


def propose(journal: list[dict], rules: dict[str, Rules], last_days: list[str], sources: dict[str, str] | None = None,
            core: dict[str, str] | None = None, cands: dict[str, str] | None = None) -> list[Proposal]:
    """The weekly big lesson, per source, from the last WINDOW days: at most one proposal a source, the surest kind first
    (source on/off, then core traits, then one candidate indicator). ``sources``, ``core`` and ``cands`` default to the
    live agent's (traits.py); a study on another market passes its own (runs/panda_banknifty.py)."""
    sources, core, cands = sources or SOURCES, core or TRAITS, cands or CANDIDATES
    names = {**core, **cands, **sources}
    keep = set(last_days[-WINDOW:])
    recent = [e for e in journal if e["day"] in keep]
    out = []
    for src in sources:
        old = rules.get(src, Rules())
        mine = [e for e in recent if e.get("source", "orb5") == src]
        if not mine:
            continue
        n_all = len(mine)
        avg_all = sum(e["r"] for e in mine) / n_all
        # 1. the whole source
        if n_all >= MIN_N_SOURCE and ((old.on and avg_all < STOP_AT) or (not old.on and avg_all >= START_AT)):
            nw = Rules(v=old.v + 1, on=not old.on, stop=old.stop, min_score=old.min_score)
            verb = "Switch off" if old.on else "Switch on"
            out.append(Proposal(src, "source", nw, f'{verb} "{sources[src]}" ({n_all} signals, avg {avg_all:+.2f}R).'))
            continue
        if not old.on:
            continue                     # a source that isn't traded is only judged on whether to switch it on
        # 2. the core traits
        st = _stats(mine, lambda e: e["traits"])
        stop_core = sorted(t for t, (n, a) in st.items() if t in core and t not in NEVER_RULED and n >= MIN_N and a < STOP_AT)
        stop_core = sorted(set(stop_core) | {t for t in old.stop if t in core and st.get(t, (0, 0.0))[0] < MIN_N})
        if stop_core != sorted(t for t in old.stop if t in core):
            nw = Rules(v=old.v + 1, on=old.on, stop=sorted(stop_core + [t for t in old.stop if t in cands]), min_score=old.min_score)
            add = [t for t in stop_core if t not in old.stop]
            drop = [t for t in old.stop if t in core and t not in stop_core]
            why = " ".join(filter(None, [f"Stop taking {', '.join(names[t] for t in add)}." if add else "",
                                         f"Take {', '.join(names[t] for t in drop)} again." if drop else ""]))
            out.append(Proposal(src, "trait", nw, why))
            continue
        # 3. one candidate indicator: retire one that no longer earns its place, else add the clearest new one
        cs = _stats(mine, lambda e: e.get("cands", []))
        used = [t for t in old.stop if t in cands]
        stale = [t for t in used if cs.get(t, (0, 0.0))[0] >= MIN_N_NEW and cs[t][1] >= STOP_AT]
        if stale:
            t = stale[0]
            nw = Rules(v=old.v + 1, on=old.on, stop=[x for x in old.stop if x != t], min_score=old.min_score)
            out.append(Proposal(src, "retire", nw, f'Stop using "{names[t]}": it averages {cs[t][1]:+.2f}R now.'))
            continue
        if len(used) >= MAX_INDICATORS:
            continue
        best = None
        for t, (n, a) in cs.items():
            if t in old.stop or n < MIN_N_NEW or a >= STOP_AT:
                continue
            rest = [e["r"] for e in mine if t not in e.get("cands", [])]
            if not rest or a > sum(rest) / len(rest) - BETTER_BY:
                continue
            if best is None or a < best[2]:
                best = (t, n, a)
        if best:
            t, n, a = best
            nw = Rules(v=old.v + 1, on=old.on, stop=sorted(old.stop + [t]), min_score=old.min_score)
            out.append(Proposal(src, "indicator", nw, f'Use a new indicator: stop taking "{names[t]}" ({n} signals, avg {a:+.2f}R).'))
    return out


def exam(old: dict[str, Rules], new: dict[str, Rules], unseen: list[list[dict]], scores: dict[str, Scores],
         guard: Guard = Guard()) -> tuple[float, float, float, float]:
    """Both rule sets on days neither was built from (each a list of entries): (old R, new R, and the new rules' gain in
    the first and second half of the days)."""
    olds = [guard.day(d, old, scores) for d in unseen]
    news = [guard.day(d, new, scores) for d in unseen]
    h = len(unseen) // 2
    return sum(olds), sum(news), sum(news[:h]) - sum(olds[:h]), sum(news[h:]) - sum(olds[h:])


def adopt(p: Proposal, old_r: float, new_r: float, gain1: float, gain2: float) -> bool:
    """New rules replace the old only with enough gain in the exam; a new indicator needs more, and in both halves."""
    if p.kind == "indicator":
        return new_r >= old_r + MARGIN_NEW and gain1 > 0 and gain2 > 0
    return new_r >= old_r + MARGIN


@dataclass
class State:
    """What the agent keeps between days: scores and rules per source, and every rule change."""
    scores: dict[str, Scores] = field(default_factory=lambda: {s: Scores() for s in SOURCES})
    rules: dict[str, Rules] = field(default_factory=lambda: {s: Rules(on=s not in WATCHED) for s in SOURCES})
    history: list[dict] = field(default_factory=list)


def load(path: Path) -> State:
    if not path.exists():
        return State()
    d = json.loads(path.read_text())
    st = State()
    st.scores.update({k: Scores(**v) for k, v in d.get("scores", {}).items()})
    st.rules.update({k: Rules(**v) for k, v in d.get("rules", {}).items()})
    if (r := st.rules["rsi60"]) == Rules(on=False):            # still as it began, only watched: on since 2 Jan 2027. The exam may switch it off
        r.on = True
    st.history = d.get("history", [])
    return st


def save(st: State, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"scores": {k: asdict(v) for k, v in st.scores.items()},
                               "rules": {k: asdict(v) for k, v in st.rules.items()}, "history": st.history}, indent=1))
    tmp.replace(path)
