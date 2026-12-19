import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCSV, computeForecast, metrics, demoData } from "../dist/model.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dailyCsv = fs.readFileSync(path.join(root, "dist", "data", "grid-daily.csv"), "utf8");
const hourlyCsv = fs.readFileSync(path.join(root, "dist", "data", "grid-hourly-max.csv"), "utf8");

// 1. Validation & edge cases
assert.throws(() => parseCSV("date,other\n2025-01-01,100\n"), /demand_mw/);
assert.throws(() => parseCSV("date,demand_mw\n2025-13-40,1000\n"), /YYYY-MM-DD/);
assert.throws(() => parseCSV("date,demand_mw\n2025-01-01,1000\n2025-01-01,1100\n"), /Duplicate daily date/);
assert.throws(() => parseCSV("date,demand_mw\n2025-01-01,\n"), /Missing demand_mw/);
assert.throws(() => parseCSV("date,demand_mw\n" + Array.from({ length: 10 }, (_, i) => `2025-01-${String(i + 1).padStart(2, "0")},10000`).join("\n")), /at least 60/);

// 2. Empty metrics when lead has no eligible scores
const empty = metrics([], []);
assert.equal(empty.n, 0);
assert.equal(empty.mae, null);
assert.equal(empty.rmse, null);

// 3. Demo data works and produces finite forecasts
const demo = demoData();
const demoRes = computeForecast(demo);
assert.equal(demoRes.results.length, 30);
assert.ok(Number.isFinite(demoRes.results[0].model));

// 4. Recompute BPDB daily evening-peak metrics (all 30 leads summary)
const bpdbRows = parseCSV(dailyCsv);
const bpdbRes = computeForecast(bpdbRows);
const lead1 = bpdbRes.results[0];
const lead7 = bpdbRes.results[6];
const lead14 = bpdbRes.results[13];
const lead30 = bpdbRes.results[29];
console.log(`BPDB_DAILY count=${bpdbRows.length}`);
console.log(`  lead1 : n=${lead1.scores.model.n} ridge_MAE=${lead1.scores.model.mae?.toFixed(2)} base_MAE=${lead1.scores.baseline.mae?.toFixed(2)}`);
console.log(`  lead7 : n=${lead7.scores.model.n} ridge_MAE=${lead7.scores.model.mae?.toFixed(2)} base_MAE=${lead7.scores.baseline.mae?.toFixed(2)}`);
console.log(`  lead14: n=${lead14.scores.model.n} ridge_MAE=${lead14.scores.model.mae?.toFixed(2)} base_MAE=${lead14.scores.baseline.mae?.toFixed(2)}`);
console.log(`  lead30: n=${lead30.scores.model.n} ridge_MAE=${lead30.scores.model.mae?.toFixed(2)} base_MAE=${lead30.scores.baseline.mae?.toFixed(2)}`);

const hourlyMaxRows = parseCSV(hourlyCsv);
const hMaxRes = computeForecast(hourlyMaxRows);
console.log(`PGCB_HOURLY_MAX count=${hourlyMaxRows.length}`);
console.log(`  lead1 : n=${hMaxRes.results[0].scores.model.n} ridge_MAE=${hMaxRes.results[0].scores.model.mae?.toFixed(2)} base_MAE=${hMaxRes.results[0].scores.baseline.mae?.toFixed(2)}`);
console.log(`  lead14: n=${hMaxRes.results[13].scores.model.n} ridge_MAE=${hMaxRes.results[13].scores.model.mae?.toFixed(2)} base_MAE=${hMaxRes.results[13].scores.baseline.mae?.toFixed(2)}`);

// 5. Fixed-origin causality test across leads 1..30 for BOTH datasets (BPDB daily & PGCB hourly-max):
// Perturb all observations strictly after cutoff+10 (leaving rows <= cutoff+10 and training data unchanged).
// Every backtest prediction with origin <= cutoff+10 must be bit-for-bit identical!
for (const [label, csvText] of [["BPDB_DAILY", dailyCsv], ["PGCB_HOURLY_MAX", hourlyCsv]]) {
  const baseRows = parseCSV(csvText);
  const baseOut = computeForecast(baseRows);
  const perturbed = baseRows.map(r => (r.day > baseOut.cutoff + 10 ? { ...r, load: r.load + 9999, temp: (r.temp ?? 30) + 25 } : r));
  const pertOut = computeForecast(perturbed);
  assert.equal(baseOut.cutoff, pertOut.cutoff);
  let checked = 0;
  for (let lead = 1; lead <= 30; lead++) {
    const bRows = baseOut.results[lead - 1].backtest;
    const pRows = pertOut.results[lead - 1].backtest;
    for (let i = 0; i < bRows.length; i++) {
      const origin = bRows[i].day - lead;
      if (origin <= baseOut.cutoff + 10) {
        assert.equal(bRows[i].model, pRows[i].model, `Future leakage in ${label} model at lead=${lead}, day=${bRows[i].day}`);
        assert.equal(bRows[i].baseline, pRows[i].baseline, `Future leakage in ${label} baseline at lead=${lead}, day=${bRows[i].day}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 0, `Causality test checked zero rows for ${label}`);
  console.log(`CAUSALITY_OK ${label} checked=${checked} holdout predictions across leads 1..30 (exact match)`);
}
console.log("ALL_NODE_TESTS_PASSED");
