"""Causality perturbation test calling the shared production feature builder."""
from pathlib import Path
import sys

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python-model"))

from features import build_features, load_hourly_series  # noqa: E402


def test_python_hourly_features_and_model_are_strictly_causal():
    load, _ = load_hourly_series(ROOT / "python-model" / "pgcb_V1_raw.csv")
    next_day = load.index.max().normalize() + pd.Timedelta(days=1)
    target_day = pd.Timestamp("2026-02-20", tz="Asia/Dhaka")
    assert target_day < next_day

    X1, y1 = build_features(load)
    # Perturb every observation strictly on or after target_day
    load_perturbed = load.copy()
    load_perturbed.loc[load_perturbed.index >= target_day] = (
        load_perturbed.loc[load_perturbed.index >= target_day] + 5000.0
    )
    X2, _ = build_features(load_perturbed)

    split = next_day - pd.Timedelta(days=365)
    train_mask = (X1.index < split) & y1.notna()
    target_mask = (X1.index >= target_day) & (X1.index < target_day + pd.Timedelta(days=1))

    pd.testing.assert_frame_equal(X1.loc[target_mask], X2.loc[target_mask])

    m1 = HistGradientBoostingRegressor(
        max_iter=180, max_leaf_nodes=23, early_stopping=False, random_state=42
    ).fit(X1.loc[train_mask], y1.loc[train_mask])
    pred1 = m1.predict(X1.loc[target_mask])
    pred2 = m1.predict(X2.loc[target_mask])
    np.testing.assert_array_equal(pred1, pred2)
