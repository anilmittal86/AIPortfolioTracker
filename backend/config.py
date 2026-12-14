"""Central configuration using pathlib for cross-platform Windows/POSIX support."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR: Path = Path(__file__).resolve().parent.parent
BACKEND_DIR: Path = Path(__file__).resolve().parent
DATA_DIR: Path = BASE_DIR / "data"

load_dotenv(BASE_DIR / ".env")

DEFAULT_DB_PATH: Path = DATA_DIR / "portfolio_benchmark.db"


def get_db_path() -> Path:
    """Resolve the active SQLite database path from env or default."""
    env_path = os.getenv("DATABASE_PATH", "").strip()
    if env_path:
        p = Path(env_path)
        return p if p.is_absolute() else (BASE_DIR / p)
    return DEFAULT_DB_PATH


INITIAL_CAPITAL: float = 1_000_000.0
WEIGHT_SUM_TARGET: float = 100.0
WEIGHT_SUM_TOLERANCE: float = 0.01

HORIZON_CALENDAR_DAYS: dict[str, int] = {
    "1M": 30,
    "3M": 90,
    "6M": 180,
    "1Y": 365,
}


@dataclass(frozen=True)
class BenchmarkDefinition:
    universe: str
    display_name: str
    yf_ticker: str
    fallback_yf_ticker: str | None = None


BENCHMARK_DEFINITIONS: tuple[BenchmarkDefinition, ...] = (
    BenchmarkDefinition(
        universe="NIFTY 500",
        display_name="Nifty 500",
        yf_ticker="^CRSLDX",
        fallback_yf_ticker=None,
    ),
    BenchmarkDefinition(
        universe="NIFTY 50",
        display_name="Nifty 50",
        yf_ticker="^NSEI",
        fallback_yf_ticker="NIFTYBEES.NS",
    ),
    BenchmarkDefinition(
        universe="NIFTY MIDCAP 150",
        display_name="Nifty Midcap 150",
        yf_ticker="MID150BEES.NS",
        fallback_yf_ticker=None,
    ),
    BenchmarkDefinition(
        universe="NIFTY SMALLCAP 250",
        display_name="Nifty Smallcap 250",
        yf_ticker="HDFCSML250.NS",
        fallback_yf_ticker="SMALLCAP.NS",
    ),
    BenchmarkDefinition(
        universe="NIFTY 200",
        display_name="Nifty 200",
        yf_ticker="^CNX200",
        fallback_yf_ticker=None,
    ),
)

BENCHMARK_BY_UNIVERSE: dict[str, BenchmarkDefinition] = {
    item.universe: item for item in BENCHMARK_DEFINITIONS
}

BENCHMARK_BY_TICKER: dict[str, BenchmarkDefinition] = {
    item.yf_ticker: item for item in BENCHMARK_DEFINITIONS
}
for _item in BENCHMARK_DEFINITIONS:
    if _item.fallback_yf_ticker:
        BENCHMARK_BY_TICKER[_item.fallback_yf_ticker] = _item

GENERATION_MODES: tuple[str, ...] = (
    "api_web_search",
    "api_grounded_csv",
    "manual_import",
)
PORTFOLIO_STATUSES: tuple[str, ...] = ("PENDING_T0_CLOSE", "ACTIVE")
LOCK_MODES: tuple[str, ...] = ("NEXT_EOD_CLOSE", "LATEST_CLOSE_NOW")

YFINANCE_BATCH_SIZE: int = 25
YFINANCE_MAX_RETRIES: int = 3
YFINANCE_RETRY_BACKOFF_SECONDS: float = 1.5
