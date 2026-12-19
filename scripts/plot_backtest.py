"""Generate a verified chronological backtest figure covering the last 14 calendar dates."""
from pathlib import Path
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd

root = Path(__file__).resolve().parents[1]
bt = pd.read_csv(root / "python-model" / "backtest.csv", index_col=0, parse_dates=True)
paired = bt.dropna()

end_date = paired.index.max().normalize()
start_date = end_date - pd.Timedelta(days=13)
window = paired.loc[paired.index >= start_date]
unique_dates = sorted(window.index.normalize().unique())
assert len(unique_dates) == 14, f"Expected 14 calendar dates, got {len(unique_dates)}"
assert unique_dates[0].strftime("%Y-%m-%d") == "2026-02-23", f"Unexpected start date: {unique_dates[0]}"
assert unique_dates[-1].strftime("%Y-%m-%d") == "2026-03-08", f"Unexpected end date: {unique_dates[-1]}"

fig, axes = plt.subplots(2, 1, figsize=(10.5, 6.4), gridspec_kw={"height_ratios": [1.3, 1.0]})
axes[0].plot(window.index, window["actual"], label="Actual recorded demand", color="#111827", lw=1.4)
axes[0].plot(window.index, window["forecast"], label="HistGradientBoosting (day-ahead)", color="#2563eb", lw=1.2)
axes[0].plot(window.index, window["last_week"], label="Weekly seasonal naive (lag 7d)", color="#d97706", lw=1.0, ls="--", alpha=0.85)
axes[0].set_title(
    f"PGCB Hourly Day-Ahead Holdout Backtest (14 Calendar Dates: "
    f"{unique_dates[0].strftime('%Y-%m-%d')} to {unique_dates[-1].strftime('%Y-%m-%d')}, n={len(window)} hrs)"
)
axes[0].set_ylabel("Demand (MW)")
axes[0].set_ylim(7600, 15200)
axes[0].grid(True, alpha=0.3)
axes[0].legend(loc="upper center", ncol=3, fontsize=9)

err_m = (paired["forecast"] - paired["actual"]).abs()
err_b = (paired["last_week"] - paired["actual"]).abs()
by_hour_m = err_m.groupby(paired.index.hour).mean()
by_hour_b = err_b.groupby(paired.index.hour).mean()
axes[1].plot(by_hour_m.index, by_hour_m.values, "o-", color="#2563eb", label=f"HistGradientBoosting (overall MAE {err_m.mean():.1f} MW)")
axes[1].plot(by_hour_b.index, by_hour_b.values, "s--", color="#d97706", label=f"Weekly naive (overall MAE {err_b.mean():.1f} MW)")
axes[1].set_title(f"Mean Absolute Error by Hour of Day (n = {len(paired)} paired hours, Asia/Dhaka)")
axes[1].set_xlabel("Hour of day (01:00-23:00; 00:00 absent in holdout year)")
axes[1].set_ylabel("MAE (MW)")
axes[1].set_xticks(range(1, 24))
axes[1].set_ylim(340, 1200)
axes[1].grid(True, alpha=0.3)
axes[1].legend(loc="center left", bbox_to_anchor=(0.01, 0.42), fontsize=9)

plt.tight_layout()
out = root / "docs" / "forecast_backtest_comparison.png"
fig.savefig(out, dpi=180)
plt.close(fig)
print(
    f"Saved {out} | start={unique_dates[0].strftime('%Y-%m-%d')} "
    f"end={unique_dates[-1].strftime('%Y-%m-%d')} dates={len(unique_dates)} rows={len(window)}"
)
