from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from typing import Any, Literal

OptionType = Literal["CE", "PE"]


@dataclass(frozen=True)
class Bar:
    ts: datetime        # bar START time, tz-aware IST
    open: float
    high: float
    low: float
    close: float
    volume: float = 0.0


@dataclass
class Snapshot:
    """A closed bar plus the indicator values known at its close."""
    bar: Bar
    ema_fast: float | None = None
    ema_slow: float | None = None
    rsi: float | None = None
    vwap: float | None = None
    adx: float | None = None
    plus_di: float | None = None
    minus_di: float | None = None

    @property
    def ready(self) -> bool:
        return None not in (self.ema_fast, self.ema_slow, self.rsi, self.vwap,
                            self.adx, self.plus_di, self.minus_di)

    def brief(self) -> str:
        def f(v: float | None, nd: int = 1) -> str:
            return "—" if v is None else f"{v:.{nd}f}"
        return (f"C={self.bar.close:.2f} EMA5={f(self.ema_fast)} EMA15={f(self.ema_slow)} "
                f"VWAP={f(self.vwap)} RSI={f(self.rsi)} ADX={f(self.adx)}")


@dataclass(frozen=True)
class OptionContract:
    underlying: str
    expiry: date
    strike: int
    opt_type: OptionType
    monthly: bool = False

    _MONTH_CODES = "123456789OND"

    @property
    def symbol(self) -> str:
        """NSE trading symbol, e.g. NIFTY26D0126000CE (weekly) or NIFTY26DEC26000CE (monthly)."""
        yy = self.expiry.strftime("%y")
        if self.monthly:
            return f"{self.underlying}{yy}{self.expiry.strftime('%b').upper()}{self.strike}{self.opt_type}"
        m = self._MONTH_CODES[self.expiry.month - 1]
        return f"{self.underlying}{yy}{m}{self.expiry.day:02d}{self.strike}{self.opt_type}"


@dataclass
class Fill:
    contract: OptionContract
    side: Literal["BUY", "SELL"]
    qty: int
    price: float
    ts: datetime
    charges: float


@dataclass
class Position:
    contract: OptionContract
    qty: int
    entry_time: datetime
    entry_price: float
    entry_spot: float
    entry_charges: float
    stop_loss: float
    target: float
    entry_reason: str
    breakeven_moved: bool = False
    last_price: float = 0.0
    peak_price: float = 0.0
    bars_held: int = 0

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["contract"] = {**asdict(self.contract), "expiry": self.contract.expiry.isoformat()}
        d["entry_time"] = self.entry_time.isoformat()
        return d

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "Position":
        c = d["contract"]
        contract = OptionContract(c["underlying"], date.fromisoformat(c["expiry"]),
                                  int(c["strike"]), c["opt_type"], bool(c.get("monthly", False)))
        return cls(**{**d, "contract": contract,
                      "entry_time": datetime.fromisoformat(d["entry_time"])})


@dataclass
class Trade:
    trade_id: int
    symbol: str
    opt_type: OptionType
    strike: int
    expiry: date
    qty: int
    entry_time: datetime
    exit_time: datetime
    entry_spot: float
    exit_spot: float
    entry_price: float
    exit_price: float
    gross_pnl: float
    charges: float
    net_pnl: float
    exit_reason: str
    entry_reason: str = ""

    def to_row(self) -> dict[str, Any]:
        row = asdict(self)
        row["expiry"] = self.expiry.isoformat()
        row["entry_time"] = self.entry_time.isoformat()
        row["exit_time"] = self.exit_time.isoformat()
        return row


@dataclass
class Event:
    kind: Literal["ENTRY", "EXIT", "INFO", "SKIP"]
    ts: datetime
    message: str
    data: dict[str, Any] = field(default_factory=dict)
