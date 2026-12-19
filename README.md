# GridScope: Bangladesh Electricity Demand Forecasting
[**Explore the interactive GridScope dashboard ↗**](https://rizafulislam.github.io/bangladesh-load-forecast/)

Explore historical electricity demand in Bangladesh, compare
forecasting models, evaluate prediction errors and export
forecast data directly from your browser.

GridScope forecasts electricity demand in Bangladesh. The browser dashboard predicts daily peaks 1–30 days ahead. The Python model forecasts demand hour by hour for the next day. Both use chronological splits and features available at forecast time. The results below report errors for the two tasks separately.

1. Browser dashboard (`dist/`): a static ES-module web app comparing a weekly seasonal naive baseline against direct lead-specific ridge regression on two daily series with Dhaka weather—BPDB evening-peak demand (`dist/data/grid-daily.csv`) and PGCB daily maximum demand (`dist/data/grid-hourly-max.csv`).
2. Python hourly pipeline (`python-model/`): a 365-day chronological holdout using `HistGradientBoostingRegressor` in `python-model/forecast.py` on Power Grid Bangladesh (PGCB) hourly recorded demand (`python-model/pgcb_V1_raw.csv`). Pre-trained `model.joblib` is gitignored and generated locally when `forecast.py` runs.

## Daily Peak Forecasts (`dist/model.mjs`, 80/20 Chronological Split)

On BPDB daily evening-peak demand (`n = 1,477` days), direct ridge regression beat the weekly seasonal naive baseline across all four reported horizons:

| Lead | Eligible Holdout Dates (`n`) | Ridge MAE (MW) | Weekly Baseline MAE (MW) |
|---:|---:|---:|---:|
| 1 day | 294 | 665.66 | 1,262.62 |
| 7 days | 287 | 1,156.06 | 1,269.89 |
| 14 days | 280 | 1,113.04 | 1,523.81 |
| 30 days | 264 | 1,137.42 | 1,762.49 |

On the separate PGCB daily maximum across all retained readings (`n = 1,250` days):
- Lead 1 (`n = 245` holdout dates): ridge MAE 422.23 MW vs. weekly baseline 727.02 MW.
- Lead 14 (`n = 233` holdout dates): ridge MAE 756.95 MW vs. weekly baseline 946.83 MW.

### Daily Eligibility vs. Maximum Selection

The daily maximum depends on which readings count. In `scripts/prepare_data.py`, the balance check applies to each reading. It rejects a reading if the balance error exceeds `max(400 MW, 5% of demand)`. A day needs at least 23 distinct valid hours with readings exactly on the hour (`minute == 0, second == 0`). Once a day qualifies, its maximum includes all retained readings, even those between clock hours. Restricting that last step to on-the-hour readings changes 180 of the 1,250 published daily maxima. The hourly model in `python-model/forecast.py` uses only on-the-hour readings.

## Hourly Day-Ahead Forecast (`python-model/forecast.py`)

Evaluated over a 365-day chronological holdout (2025-03-09 to 2026-03-08, `Asia/Dhaka`), `HistGradientBoostingRegressor` lowered hourly MAE from 986.37 MW (`lag_7d`) to 536.89 MW across 8,387 paired hours:

| Model | Paired Hours (`n`) | Hourly MAE (MW) | Hourly RMSE (MW) | 01:00–23:00 Peak MAE (MW, 357 complete days) |
|---|---:|---:|---:|---:|
| `HistGradientBoostingRegressor` | 8,387 | 536.89 | 794.63 | 560.38 |
| Weekly seasonal naive (`lag_7d`) | 8,387 | 986.37 | 1,366.62 | 922.09 |

Data screening counts: 94,934 raw rows (4,439 off-hour, 0 duplicate hourly, 18 outside the provisional 1,000–20,000 MW screen, 4,982 absent hourly, 82,086 train, 8,391 test, 8,387 paired).

![Hourly day-ahead holdout backtest and MAE by hour of day](docs/forecast_backtest_comparison.png)
*Figure 1. PGCB hourly day-ahead holdout comparison: 14 calendar dates from 2026-02-23 through 2026-03-08 (top; 322 paired hours because 00:00 is absent) and mean absolute error by hour of day across `n = 8,387` paired hours (bottom). Midnight (00:00) is systematically absent in the holdout year.*

## Causality Checks

The tests change observations after a fixed forecast origin and check that predictions for that origin stay identical. This helps detect accidental use of future data.
- `tests/test_dashboard_model.mjs` checks both BPDB and PGCB across leads 1–30 for both ridge regression and the weekly naive baseline.
- `tests/test_causality.py` runs the same perturbation check through the shared feature builder in `python-model/features.py`.

## Limitations

- Recorded vs. unconstrained demand: raw `demand_mw` records reported grid demand rather than unconstrained demand; load shedding and reporting delays are not modeled.
- Unvalidated midnight estimate: because 00:00 is absent from the test year, the midnight row in `python-model/next_day.csv` is interpolated as the midpoint of the prior 23:00 actual and the 01:00 forecast, tagged `unvalidated_midpoint_23h_actual_01h_forecast`.
- Missing exogenous features: the Python hourly model does not include future weather forecasts or holiday flags.
- Provisional plausibility bounds: the 1,000–20,000 MW filter reflects historical values and should be revisited as peak demand grows.

## Running Locally

Browser dashboard (no build step or API key required; open `http://localhost:8000`):
```bash
python -m http.server 8000 --directory dist
```

Python hourly model and backtest plot (Python 3.11+, tested on 3.13.7; `forecast.py` generates `python-model/model.joblib` locally, which is gitignored):
```bash
cd python-model
pip install -r requirements.txt
pip install matplotlib pytest
python forecast.py
cd ..
python scripts/plot_backtest.py
```

Automated validation tests:
```bash
node tests/test_dashboard_model.mjs
python -m pytest -q
```

Rebuilding prepared daily snapshots (source inputs and SHA-256 checksums are recorded in `dist/data/coverage.json`):
```bash
python scripts/prepare_data.py <bpdb_extension.zip> <pgcb_V1_raw.csv> <open_meteo_archive.json>
```

## Datasets & Attribution

| Source | License | Coverage |
|---|---|---|
| BPDB / NLDC daily reports, compiled by Rahman & Islam (`https://doi.org/10.17632/yp5y4thtfm.1`) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 2022-07-01 – 2026-08-03 (1,477 days; original daily records preserved) |
| Power Grid Bangladesh dispatch data, compiled by Shekh & Rafi (`https://doi.org/10.17632/vpk8spw2mm.1`) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 2022-07-01 – 2026-03-08 (1,250 complete days; hourly CSV included unchanged) |
| Open-Meteo ERA5 historical weather archive (`https://open-meteo.com/en/docs/historical-weather-api`) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Matched daily `temperature_2m_max` (°C) and `precipitation_sum` (mm), `Asia/Dhaka` |

Bundled frontend asset license notices remain in `dist/assets/` (`lucide-license.txt`, `newsreader-license.txt`, `source-sans-license.txt`).
