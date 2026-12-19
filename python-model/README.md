# Bangladesh Day-Ahead Recorded Grid Demand (Python Hourly Model)

## Environment & Usage

- **Supported Python:** Python 3.11+ (tested on Python 3.13.7, Windows AMD64).
- **Install dependencies (modeling, plotting, and tests):**

```bash
pip install -r requirements.txt
pip install matplotlib pytest
```

- **Train, backtest, and generate `model.joblib`:**

```bash
python forecast.py
```

Running `forecast.py` writes three artifacts in this directory:
- `backtest.csv` — chronological 365-day holdout predictions paired with `lag_7d` weekly naive baseline
- `next_day.csv` — next calendar day hourly recorded-demand forecast
- `model.joblib` — fitted `HistGradientBoostingRegressor` (gitignored; regenerated locally by running `forecast.py`, not bundled in the repository)

Feature construction and hourly screening live in the shared importable module [`features.py`](features.py), imported by both `forecast.py` and `../tests/test_causality.py`.

## Source Data & Screening Rules

- **Source:** Md Ibrahim Shekh and Rakibul Hasan Rafi (2026), Mendeley Data V1, https://doi.org/10.17632/vpk8spw2mm.1 ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **File:** `pgcb_V1_raw.csv` (included unmodified). SHA-256: `05c2350f5f3eb398d0b5ca9e9fcdcad31509fa6e1340f8fcef15ec64cbee4dc3`.
- **Target & timezone:** Raw `demand_mw` (reported national grid **recorded** demand, MW) localized to `Asia/Dhaka`. Recorded demand does not represent unconstrained demand.
- **Filtering:** Keep exact top-of-hour observations (`minute == 0`), keep the last duplicate timestamp, exclude missing values and readings outside the provisional historical plausibility screen (`1,000–20,000 MW`). Missing target hours are never interpolated.
- **Daily aggregation (in `../scripts/prepare_data.py`):** Requires `|demand - generation - load_shedding| <= max(400, 0.05 * demand)` and at least `23` valid clock hours per day.
- **Weather archive settings (`../scripts/prepare_data.py`):** Open-Meteo historical weather archive JSON with `timezone = "Asia/Dhaka"`, daily units `temperature_2m_max` (`°C`) and `precipitation_sum` (`mm`) for Dhaka.

## Modeling & Caveats

- Each daily batch predicts the next calendar day after the `23:00` reading is available (assuming zero reporting delay), using calendar fields, same-hour lags (`1, 2, 7, 14` days), and the preceding calendar day's mean/max (requiring at least `18` valid hours).
- No future weather forecasts, load-shedding projections, or holiday flags are used in this version.
- **Unvalidated midnight caveat:** Because `00:00` is systematically absent in the holdout year (`2025-03-09` to `2026-03-08`), the midnight entry in `next_day.csv` is bridged as the midpoint between the last `23:00` observation and the `01:00` prediction and labeled `unvalidated_midpoint_23h_actual_01h_forecast`.
