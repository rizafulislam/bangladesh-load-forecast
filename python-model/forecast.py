"""Run from this directory with Python 3.11+, pandas, numpy, joblib and scikit-learn."""
from pathlib import Path
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from features import build_features, load_hourly_series

root = Path(__file__).resolve().parent
load, stats = load_hourly_series(root / "pgcb_V1_raw.csv")
next_day = load.index.max().normalize() + pd.Timedelta(days=1)
index = pd.date_range(load.index.min(), next_day + pd.Timedelta(hours=23), freq="h")
X, y = build_features(load, index=index)


def fit(mask):
    model = HistGradientBoostingRegressor(
        max_iter=180, max_leaf_nodes=23, early_stopping=False, random_state=42
    )
    return model.fit(X.loc[mask], y.loc[mask])


split = next_day - pd.Timedelta(days=365)
train = (index < split) & y.notna()
test = (index >= split) & (index < next_day) & y.notna()
model = fit(train)
results = pd.DataFrame(
    {"actual": y[test], "forecast": model.predict(X[test]), "last_week": X.loc[test, "lag_7d"]}
)
results.to_csv(root / "backtest.csv", float_format="%.2f")
paired = results.dropna()
print("Test period", split, "through", next_day - pd.Timedelta(hours=1))
print(
    "Raw rows, off-hour, duplicate hourly, screened hourly, absent hourly, train, test, paired:",
    stats["raw_rows"],
    stats["off_hour_rows"],
    stats["duplicate_hourly"],
    stats["screened_hourly"],
    stats["absent_hourly"],
    int(train.sum()),
    int(test.sum()),
    len(paired),
)
for col in ["forecast", "last_week"]:
    err = paired[col] - paired.actual
    reported = paired[paired.index.hour != 0]
    complete = reported.groupby(reported.index.normalize()).filter(lambda g: len(g) == 23)
    peaks = complete.resample("D").max()
    print(
        col,
        "MAE",
        err.abs().mean(),
        "RMSE",
        np.sqrt((err ** 2).mean()),
        "01-23 peak MAE",
        (peaks[col] - peaks.actual).abs().mean(),
        "complete days",
        len(complete) // 23,
    )
final = fit(y.notna())
joblib.dump(final, root / "model.joblib")
future = X.loc[next_day:]
out = pd.DataFrame(
    {"forecast_mw": final.predict(future), "method": "gradient_boosting"}, index=future.index
)
# Midnight is systematically missing in the test year. Bridge it using only
# the last observation and the model's already available 01:00 prediction.
out.iloc[0, 0] = (load.iloc[-1] + out.iloc[1, 0]) / 2
out.iloc[0, 1] = "unvalidated_midpoint_23h_actual_01h_forecast"
out.to_csv(root / "next_day.csv", index_label="datetime", float_format="%.1f")
