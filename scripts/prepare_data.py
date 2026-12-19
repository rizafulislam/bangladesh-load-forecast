"""Prepare the app's daily grid snapshots from archived source downloads."""
import argparse
import csv
import hashlib
import io
import json
import math
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path

START = date(2022, 7, 1)
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "dist" / "data"


def float_or_none(value):
    try:
        converted = float(str(value).replace(",", ""))
        return converted if math.isfinite(converted) else None
    except ValueError:
        return None


def hourly_rows(path):
    with path.open(encoding="utf-8-sig") as source:
        for row in csv.DictReader(source):
            try:
                timestamp = datetime.fromisoformat(row["datetime"])
            except ValueError:
                continue
            yield timestamp, row["demand_mw"], row["generation_mw"], row["load_shedding"]


def bpdb_rows(path):
    with zipfile.ZipFile(path) as archive:
        name = next(name for name in archive.namelist() if name.endswith("Bangladesh_Electricity_Dataset_2019_2026.csv"))
        with archive.open(name) as source:
            daily = {}
            for row in csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig")):
                day = date.fromisoformat(row["Date"][:10])
                demand = float_or_none(row["Max. Demand at eve. peak (Generation end)"])
                generation = float_or_none(row["Evening-peak Generation (Generation end)"])
                if day < START or demand is None or demand <= 0:
                    continue
                if day in daily:
                    raise ValueError(f"Duplicate BPDB date: {day}")
                daily[day] = (demand, generation, None)
            return dict(sorted(daily.items()))


def make_daily(rows):
    measurements = defaultdict(set)
    stats = Counter()
    for timestamp, raw_demand, raw_generation, raw_shed in rows:
        day = timestamp.date()
        if day < START:
            continue
        stats["input_rows_in_period"] += 1
        demand = float_or_none(raw_demand)
        generation = float_or_none(raw_generation)
        shed = float_or_none(raw_shed)
        if demand is None or generation is None or shed is None or min(demand, generation, shed) < 0 or demand == 0 or generation == 0:
            stats["invalid_readings"] += 1
            continue
        if abs(demand - generation - shed) > max(400, demand * 0.05):
            stats["balance_failures"] += 1
            continue
        measurements[timestamp].add((demand, generation))

    groups = defaultdict(list)
    for timestamp, readings in measurements.items():
        if len(readings) != 1:
            stats["conflicting_timestamps"] += 1
            continue
        demand, generation = next(iter(readings))
        groups[timestamp.date()].append((timestamp, demand, generation))

    daily = {}
    for day, readings in sorted(groups.items()):
        valid_hours = {time.hour for time, _, _ in readings if time.minute == 0 and time.second == 0}
        if len(valid_hours) < 23:
            stats["insufficient_day_coverage"] += 1
            continue
        daily[day] = max(row[1] for row in readings), max(row[2] for row in readings), len(valid_hours)
    return daily, stats


def build(args):
    with args.weather.open() as file:
        archive = json.load(file)
    daily_weather = archive["daily"]
    assert archive["timezone"] == "Asia/Dhaka"
    assert archive["daily_units"]["temperature_2m_max"] == "°C"
    assert archive["daily_units"]["precipitation_sum"] == "mm"
    weather = dict(zip(daily_weather["time"], zip(daily_weather["temperature_2m_max"], daily_weather["precipitation_sum"])))
    hourly, stats = make_daily(hourly_rows(args.hourly))
    bpdb = bpdb_rows(args.bpdb)
    report = {
        "real": write_dataset("grid-daily.csv", bpdb, weather),
        "hourly": write_dataset("grid-hourly-max.csv", hourly, weather),
        "hourly_quality": dict(stats),
        "input_sha256": {
            key: sha256(getattr(args, key)) for key in ("bpdb", "hourly", "weather")
        },
    }
    (OUTPUT / "coverage.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


def sha256(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def write_dataset(name, daily, weather):
    start, end = min(daily), max(daily)
    with (OUTPUT / name).open("w", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(("date", "demand_mw", "generation_mw", "temp_max_c", "precipitation_mm", "valid_clock_hours"))
        for day, (demand, generation, coverage) in daily.items():
            writer.writerow((day, demand, generation, *weather.get(str(day), ("", "")), coverage))
    return dict(
        start=str(start),
        end=str(end),
        count=len(daily),
        weather_days=sum(all(v is not None for v in weather.get(str(day), (None, None))) for day in daily),
        calendar_gaps=(end - start).days + 1 - len(daily),
        days_with_23_hours=sum(coverage == 23 for _, _, coverage in daily.values()),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bpdb", type=Path, help="Mendeley BPDB extension ZIP")
    parser.add_argument("hourly", type=Path, help="Mendeley PGCB pgcb_V1_raw.csv")
    parser.add_argument("weather", type=Path, help="Open-Meteo archive JSON in Asia/Dhaka")
    build(parser.parse_args())
