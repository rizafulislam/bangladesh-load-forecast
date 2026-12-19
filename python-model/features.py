"""Shared hourly data screening and causal feature-engineering functions."""
from __future__ import annotations

from pathlib import Path
import pandas as pd

MIN_VALID_MW = 1000.0
MAX_VALID_MW = 20000.0
LAG_DAYS = (1, 2, 7, 14)
MIN_PRIOR_DAY_HOURS = 18


def load_hourly_series(csv_path: str | Path) -> tuple[pd.Series, dict[str, int]]:
    """Load PGCB raw hourly CSV, keep last duplicate on exact clock hours, and screen bounds."""
    raw = pd.read_csv(csv_path, parse_dates=["datetime"])
    raw = raw.set_index("datetime").tz_localize("Asia/Dhaka").sort_index()
    hourly = raw.loc[raw.index.minute == 0, "demand_mw"]
    duplicates = hourly.index.duplicated(keep="last")
    hourly = hourly[~duplicates]
    valid = hourly.between(MIN_VALID_MW, MAX_VALID_MW)
    load = hourly.where(valid).asfreq("h")
    stats = {
        "raw_rows": int(len(raw)),
        "off_hour_rows": int((raw.index.minute != 0).sum()),
        "duplicate_hourly": int(duplicates.sum()),
        "screened_hourly": int((~valid).sum()),
        "absent_hourly": int(len(load) - len(hourly)),
    }
    return load, stats


def build_features(load: pd.Series, index: pd.DatetimeIndex | None = None) -> tuple[pd.DataFrame, pd.Series]:
    """Build strictly causal calendar, same-hour lag, and prior-day summary features.

    Every hour of a target calendar day uses only same-hour lags from at least 24 h
    earlier and the immediately preceding calendar day's mean/max (requiring at least
    ``MIN_PRIOR_DAY_HOURS`` valid readings).
    """
    if index is None:
        next_day = load.index.max().normalize() + pd.Timedelta(days=1)
        index = pd.date_range(load.index.min(), next_day + pd.Timedelta(hours=23), freq="h")
    y = load.reindex(index)
    X = pd.DataFrame(index=index)
    X["hour"] = index.hour
    X["weekday"] = index.dayofweek
    X["month"] = index.month
    for days in LAG_DAYS:
        X[f"lag_{days}d"] = y.shift(days * 24)
    daily = load.resample("D").agg(["mean", "max", "count"])
    prior_days = index.normalize() - pd.Timedelta(days=1)
    for field in ("mean", "max"):
        X["prior_day_" + field] = (
            daily[field].where(daily["count"] >= MIN_PRIOR_DAY_HOURS).reindex(prior_days).to_numpy()
        )
    return X, y
