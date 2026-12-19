export const DAY = 86400000;
const MAX_LEAD = 30;

export function dayNumber(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value
    ? stamp / DAY : NaN;
}

export function iso(day) {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

export function parseCSV(source) {
  const records = [];
  let row = [], field = "", quoted = false, closed = false;
  const addField = () => { row.push(field.trim()); field = ""; closed = false; };
  const addRow = () => { addField(); if (row.some(Boolean)) records.push(row); row = []; };
  const input = source.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === '"') {
      if (field.trim() || closed) throw new Error("Unexpected quote in CSV.");
      field = ""; quoted = true;
    } else if (char === ",") addField();
    else if (char === "\n" || char === "\r") {
      addRow();
      if (char === "\r" && input[i + 1] === "\n") i++;
    } else {
      if (closed && !/\s/.test(char)) throw new Error("Unexpected text after a quoted CSV field.");
      field += char;
    }
  }
  if (quoted) throw new Error("A quoted CSV field is missing its closing quote.");
  addRow();
  const headers = records.shift()?.map(x => x.toLowerCase());
  const find = names => headers?.findIndex(x => names.includes(x)) ?? -1;
  const dateCol = find(["date", "day"]), loadCol = find(["demand_mw", "load_mw", "peak_demand_mw"]);
  const genCol = find(["generation_mw", "peak_generation_mw"]);
  const tempCol = find(["temp_max_c", "temperature_2m_max"]);
  const rainCol = find(["precipitation_mm", "precipitation_sum"]);
  if (dateCol < 0 || loadCol < 0) throw new Error("Include date and demand_mw columns in the CSV.");
  if (records.length > 25000) throw new Error("Upload a CSV with at most 25,000 daily rows.");
  const seen = new Set();
  const number = (value, name, line, min, max) => {
    if (value === undefined || value === "") return null;
    const n = Number(value);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ||
        !Number.isFinite(n) || n < min || n > max) {
      throw new Error(`Invalid ${name} on data row ${line}.`);
    }
    return n;
  };
  const data = records.map((cells, index) => {
    const line = index + 1;
    if (cells.length !== headers.length) throw new Error(`Column count differs on data row ${line}.`);
    const day = dayNumber(cells[dateCol]);
    if (!Number.isFinite(day)) throw new Error(`Use YYYY-MM-DD dates. Check data row ${line}.`);
    if (seen.has(day)) throw new Error(`Duplicate daily date ${iso(day)}.`);
    seen.add(day);
    const load = number(cells[loadCol], "demand_mw", line, 0, 1000000000);
    if (load === null) throw new Error(`Missing demand_mw on data row ${line}. Omit days with missing demand.`);
    return {
      day, load,
      generation: number(cells[genCol], "generation_mw", line, 0, 1000000000),
      temp: number(cells[tempCol], "temp_max_c", line, -90, 70),
      rain: number(cells[rainCol], "precipitation_mm", line, 0, 3000)
    };
  }).sort((a, b) => a.day - b.day);
  if (data.length < 60) throw new Error("Include at least 60 observations for a chronological model comparison.");
  return data;
}

export function demoData() {
  const start = dayNumber("2024-01-01");
  return Array.from({ length: 731 }, (_, index) => {
    const day = start + index;
    const annual = Math.sin((index - 83) * 2 * Math.PI / 365.25);
    const weekday = new Date(day * DAY).getUTCDay();
    const noise = (Math.sin(index * 42.11) + Math.cos(index * 12.91)) * 155;
    const load = 12200 + 1850 * annual + 1.7 * index + noise - ([5, 6].includes(weekday) ? 590 : 0);
    return { day, load: Math.round(load), generation: Math.round(load - 280 - noise / 3), temp: 30 + annual * 6, rain: null };
  });
}

function baseline(byDay, origin, target) {
  const first = target - 7 * Math.ceil((target - origin) / 7);
  for (let date = first; date > first - 28; date -= 7) {
    if (byDay.has(date)) return byDay.get(date).load;
  }
  return byDay.get(origin).load;
}

function summarizeOrigins(rows, byDay) {
  const result = new Map();
  for (const row of rows) {
    const previous = byDay.get(row.day - 1)?.load ?? row.load;
    const weekAgo = byDay.get(row.day - 7)?.load ?? row.load;
    let sum = 0, count = 0, weekSum = 0, weekCount = 0;
    for (let lag = 0; lag < 28; lag++) {
      const value = byDay.get(row.day - lag)?.load;
      if (value === undefined) continue;
      sum += value; count++;
      if (lag < 7) { weekSum += value; weekCount++; }
    }
    result.set(row.day, [
      row.load, previous, weekAgo, weekSum / weekCount, sum / count,
      row.temp ?? 28, row.temp == null ? 1 : 0,
      Math.log1p(row.rain ?? 0), row.rain == null ? 1 : 0
    ]);
  }
  return result;
}

function features(originFeatures, target) {
  const weekday = ((target + 4) % 7 + 7) % 7;
  const phase = target * 2 * Math.PI / 365.2425;
  return [
    ...originFeatures,
    ...Array.from({ length: 6 }, (_, i) => weekday === i ? 1 : 0),
    Math.sin(phase), Math.cos(phase), Math.sin(2 * phase), Math.cos(2 * phase)
  ];
}

function fitRidge(samples) {
  const cols = samples[0].x.length;
  const n = samples.length;
  const mean = Array(cols).fill(0);
  const scale = Array(cols).fill(0);
  let avgY = 0;
  for (const { x, y } of samples) {
    for (let i = 0; i < cols; i++) mean[i] += x[i] / n;
    avgY += y / n;
  }
  for (const { x } of samples) {
    for (let i = 0; i < cols; i++) scale[i] += (x[i] - mean[i]) ** 2 / n;
  }
  const sd = scale.map(value => Math.sqrt(value) || 1);
  const matrix = Array.from({ length: cols }, () => Array(cols + 1).fill(0));
  for (const { x, y } of samples) {
    const z = x.map((v, i) => (v - mean[i]) / sd[i]);
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j <= i; j++) matrix[i][j] += z[i] * z[j];
      matrix[i][cols] += z[i] * (y - avgY);
    }
  }
  for (let i = 0; i < cols; i++) {
    for (let j = i + 1; j < cols; j++) matrix[i][j] = matrix[j][i];
    matrix[i][i] += 0.025 * n;
  }
  for (let k = 0; k < cols; k++) {
    const pivot = matrix[k][k];
    for (let j = k; j <= cols; j++) matrix[k][j] /= pivot;
    for (let i = 0; i < cols; i++) {
      if (i === k) continue;
      const factor = matrix[i][k];
      for (let j = k; j <= cols; j++) matrix[i][j] -= factor * matrix[k][j];
    }
  }
  return x => Math.max(0, x.reduce((sum, v, i) => sum + (v - mean[i]) / sd[i] * matrix[i][cols], avgY));
}

export function metrics(actual, prediction) {
  let absolute = 0, squared = 0, relative = 0, percentageCount = 0;
  for (let i = 0; i < actual.length; i++) {
    const error = Math.abs(prediction[i] - actual[i]);
    absolute += error;
    squared += error ** 2;
    if (actual[i] > 0) { relative += error / actual[i]; percentageCount++; }
  }
  const n = actual.length;
  return {
    mae: n ? absolute / n : null,
    rmse: n ? Math.sqrt(squared / n) : null,
    mape: percentageCount ? 100 * relative / percentageCount : null,
    n, percentageCount
  };
}

export function computeForecast(rows) {
  const first = rows[0].day, last = rows.at(-1).day;
  const cutoff = rows[Math.floor(rows.length * 0.8) - 1].day;
  const byDay = new Map(rows.map(row => [row.day, row]));
  const originFeatures = summarizeOrigins(rows, byDay);
  const results = [];
  for (let lead = 1; lead <= MAX_LEAD; lead++) {
    const train = [], all = [], holdout = [];
    for (const row of rows) {
      const origin = row.day - lead;
      if (origin < first + 7 || !originFeatures.has(origin)) continue;
      const x = features(originFeatures.get(origin), row.day);
      const sample = { x, y: row.load };
      all.push(sample);
      if (row.day <= cutoff) train.push(sample);
      else if (origin >= cutoff) holdout.push({ ...sample, origin, day: row.day });
    }
    const predict = train.length >= 15 ? fitRidge(train) : null;
    const rowsForScore = holdout.map(row => ({
      day: row.day, load: row.y,
      baseline: baseline(byDay, row.origin, row.day),
      model: predict ? predict(row.x) : null
    }));
    const actual = rowsForScore.map(row => row.load);
    const target = last + lead;
    const finalFit = all.length >= 15 ? fitRidge(all) : null;
    results.push({
      day: target,
      baseline: baseline(byDay, last, target),
      model: finalFit ? finalFit(features(originFeatures.get(last), target)) : null,
      scores: {
        baseline: metrics(actual, rowsForScore.map(row => row.baseline)),
        model: predict ? metrics(actual, rowsForScore.map(row => row.model)) : metrics([], [])
      },
      backtest: rowsForScore
    });
  }
  return { results, cutoff, testStart: rows.find(row => row.day > cutoff).day };
}
