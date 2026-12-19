"""Unit tests for scripts/prepare_data.py daily eligibility and max-selection rules."""

from datetime import date, datetime
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from prepare_data import make_daily  # noqa: E402


def test_eligible_day_uses_off_hour_reading_for_daily_max():
    rows = []
    # Eligible day: 23 valid on-the-hour observations (00:00..22:00) plus a larger off-hour peak at 19:30.
    for hour in range(23):
        rows.append((datetime(2024, 5, 10, hour, 0, 0), "10000", "10000", "0"))
    rows.append((datetime(2024, 5, 10, 19, 30, 0), "12500", "12500", "0"))

    # Ineligible day: only 22 valid on-the-hour observations plus a larger off-hour reading.
    for hour in range(22):
        rows.append((datetime(2024, 5, 11, hour, 0, 0), "9000", "9000", "0"))
    rows.append((datetime(2024, 5, 11, 20, 15, 0), "15000", "15000", "0"))

    daily, stats = make_daily(rows)

    assert date(2024, 5, 10) in daily
    assert daily[date(2024, 5, 10)] == (12500.0, 12500.0, 23)
    assert date(2024, 5, 11) not in daily
    assert stats["insufficient_day_coverage"] == 1
