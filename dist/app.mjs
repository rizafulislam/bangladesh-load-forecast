import { DAY, demoData, dayNumber, iso, parseCSV } from "./model.mjs";
import { makeChart } from "./chart.mjs";

const $ = id => document.getElementById(id);
const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const quantity = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const fmtDate = day => dateFmt.format(day * DAY);
const state = {
  kind: "real", rows: [], ready: null, view: "outlook", range: "90", lead: 14,
  visibility: { load: true, generation: false, model: true, baseline: true },
  chart: null, worker: null, uploaded: null, real: null, hourly: null, realError: "", modelError: ""
};
const chart = makeChart($("plot"), $("chart-tip"));
const isGrid = kind => kind === "real" || kind === "hourly";
const modelNames = { baseline: "Seasonal naïve", model: "Ridge regression" };

function setNotice(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function statistic(id, value, unit = "") {
  const el = $(id);
  el.textContent = Number.isFinite(value) ? quantity.format(value) : "—";
  if (Number.isFinite(value) && unit) {
    const suffix = document.createElement("small");
    suffix.textContent = unit;
    el.append(suffix);
  }
}

function resetRange(days) {
  if (!state.rows.length) return;
  const first = state.rows[0].day, last = state.rows.at(-1).day;
  state.start = days ? Math.max(first, last - days + 1) : first;
  state.end = last;
}

function selectView(view) {
  state.view = view;
  if (view === "outlook" && state.rows.length && state.end !== state.rows.at(-1).day) {
    state.range = "90";
    resetRange(90);
  }
  render();
}

function applyDataset(kind) {
  const record = isGrid(kind) ? state[kind] : kind === "upload" ? state.uploaded : { rows: demoData() };
  if (!record) return;
  state.worker?.terminate();
  state.kind = kind;
  $("dataset").value = kind;
  state.rows = record.rows;
  state.ready = null;
  state.modelError = "";
  state.range = "90";
  state.visibility = { load: true, generation: false, model: true, baseline: true };
  resetRange(90);
  setNotice("data-error", state.realError);
  render();
  const worker = new Worker("./worker.mjs", { type: "module" });
  state.worker = worker;
  worker.onmessage = ({ data }) => {
    if (state.worker !== worker) return;
    state.ready = data.result ?? null;
    state.modelError = data.error ?? "";
    worker.terminate();
    state.worker = null;
    render();
  };
  worker.onerror = () => {
    if (state.worker !== worker) return;
    state.modelError = "The forecasting worker could not start. Reload the dashboard and try again.";
    worker.terminate();
    state.worker = null;
    render();
  };
  worker.postMessage(state.rows);
}

function renderDataset() {
  const { kind, rows } = state;
  const title = kind === "real" ? "BPDB · National grid evening peak" : kind === "hourly" ? "Power Grid Bangladesh · National grid daily maximum" :
    kind === "demo" ? "Synthetic demonstration" : state.uploaded.name;
  const badge = isGrid(kind) ? "Real observations" : kind === "demo" ? "Simulated data" : "User-provided data";
  $("dataset-title").textContent = title;
  $("dataset-detail").textContent = `${fmtDate(rows[0].day)} – ${fmtDate(rows.at(-1).day)} · Daily peaks · MW`;
  const marker = $("dataset-badge");
  marker.className = `dataset-status ${isGrid(kind) ? "real" : kind}`;
  marker.textContent = badge;
  marker.hidden = false;
}

function getRange() {
  return state.rows.filter(row => row.day >= state.start && row.day <= state.end);
}

function renderStats(visible, score) {
  const recent = state.rows.at(-1);
  const peak = visible.reduce((max, row) => (!max || row.load > max.load) ? row : max, null);
  const missing = state.end - state.start + 1 - visible.length;
  statistic("latest", recent.load, "MW");
  $("latest-note").textContent = `${fmtDate(recent.day)} · ${state.kind === "demo" ? "simulated" : "dataset endpoint"}`;
  statistic("peak", peak?.load, "MW");
  $("peak-note").textContent = peak ? fmtDate(peak.day) : "No observations in range";
  statistic("days", visible.length);
  $("days-note").textContent = missing ? `${quantity.format(missing)} missing calendar ${missing === 1 ? "day" : "days"}` : "Daily observations";
  const winner = getWinner(score);
  const tied = !winner && score?.baseline.mae != null && score?.model.mae != null;
  statistic("best", winner ? score[winner].mae : tied ? score.baseline.mae : null, "MW");
  $("best-note").textContent = winner ? `${modelNames[winner]} · ${state.lead}-day lead` :
    tied ? `Tied MAE · ${state.lead}-day lead` :
    state.modelError ? "Model calculation unavailable" : state.ready ? "Insufficient test dates" : "Calculating model scores";
}

function getWinner(score) {
  if (score?.baseline.mae == null || score?.model.mae == null) return null;
  if (Math.abs(score.baseline.mae - score.model.mae) < 0.05) return null;
  return score.baseline.mae < score.model.mae ? "baseline" : "model";
}

function renderScores(lead) {
  const { ready, modelError } = state;
  const scores = lead?.scores;
  const winner = getWinner(scores);
  $("lead-badge").textContent = `${state.lead}-day lead`;
  $("split-line").textContent = ready ?
    `Training ends ${fmtDate(ready.cutoff)} · Holdout starts ${fmtDate(ready.testStart)}` :
    "Chronological holdout · first 80% train, final 20% test";
  $("score-body").innerHTML = ["baseline", "model"].map(key => {
    const score = scores?.[key];
    const metric = name => score?.[name] == null ? "—" : decimal.format(score[name]);
    const mark = winner === key ? ' <span class="model-chip">Lower MAE</span>' : "";
    return `<tr${winner === key ? ' class="leading"' : ""}><td><strong>${modelNames[key]}</strong>${mark}</td><td>${metric("mae")}</td><td>${metric("rmse")}</td><td>${metric("mape")}${score?.mape == null ? "" : "%"}</td></tr>`;
  }).join("");
  let note = modelError || "Calculating chronological holdout scores…";
  if (scores) {
    const n = scores.baseline.n, m = scores.baseline.percentageCount;
    note = !scores.model.n ? "Too few eligible dates to compare both models at this lead. Try a shorter horizon or a longer dataset."
      : `${quantity.format(n)} matched test dates · Lower is better · ${m === n ? "MAPE uses all test dates" : `MAPE uses ${m} of ${n} test dates with positive demand`}`;
  }
  $("evaluation-note").textContent = note;
}

function renderChart(visible, lead) {
  const { view, ready, kind } = state;
  $("date-controls").hidden = view === "backtest";
  $("horizon-control").hidden = view === "history";
  $("chart-title").textContent = view === "backtest" ? "Holdout backtest" :
    kind === "real" ? "Daily evening peak demand" : kind === "upload" ? "Daily electricity demand" : "Daily peak demand";
  $("chart-subtitle").textContent = view === "backtest" ? `Observed demand versus ${state.lead}-day-ahead predictions` :
    view === "history" ? "Historical demand and generation" : "Historical demand and forecasts from the latest observation";
  document.querySelectorAll("[data-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
  document.querySelectorAll("[data-range]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.range === state.range)));

  const actualLabel = kind === "demo" ? "Simulated demand" : kind === "upload" ? "Uploaded demand" : "Observed demand";
  const generationLabel = kind === "demo" ? "Simulated generation" : kind === "real" ? "Evening generation" : "Historical generation";
  let points = visible.map(row => ({ ...row, type: isGrid(kind) ? "observed" : kind === "demo" ? "synthetic" : "user_provided" }));
  let start = state.start, end = state.end, forecastStart;
  const series = [{ key: "load", label: actualLabel, color: "#214f3f", fill: true }];
  const prediction = view === "backtest" ? "" : " forecast";
  if (view !== "history") {
    series.push({ key: "model", label: "Ridge" + prediction, color: "#214f3f", dash: [8, 5] },
      { key: "baseline", label: "Seasonal naïve" + prediction, color: "#535951", dash: [2, 5] });
  }
  if (view !== "backtest" && state.rows.some(row => Number.isFinite(row.generation))) {
    series.push({ key: "generation", label: generationLabel, color: "#646a61", width: 1.25 });
  }
  if (view === "outlook" && ready) {
    const forecast = ready.results.slice(0, state.lead);
    points.push(...forecast.map(row => ({ ...row, type: "forecast" })));
    forecastStart = forecast[0].day;
    end = forecast.at(-1).day;
  }
  if (view === "backtest") {
    points = (lead?.backtest ?? []).map(row => ({ ...row, type: kind === "demo" ? "backtest_synthetic" : kind === "upload" ? "backtest_user_provided" : "backtest_observed" }));
    start = points[0]?.day ?? state.start;
    end = points.at(-1)?.day ?? state.end;
  }
  const status = state.modelError || (ready ? "No eligible holdout dates for this lead" : "Calculating model forecasts…");
  state.chart = { points, start, end, forecastStart, series: series.map(item => ({ ...item, visible: state.visibility[item.key] })) };
  $("legend").innerHTML = state.chart.series.map(item => {
    const swatch = item.key === "baseline" ? "dot" : item.dash ? "dash" : item.width ? "thin" : "";
    return `<button type="button" data-series="${item.key}" aria-pressed="${item.visible}"><span aria-hidden="true" class="swatch ${swatch}" style="--swatch:${item.color}"></span>${item.label}</button>`;
  }).join("");
  const hasValues = points.some(point => state.chart.series.some(item => item.visible && Number.isFinite(point[item.key])));
  const loading = view === "backtest" && !ready && !state.modelError;
  const emptyText = view === "backtest" && !points.length ? status :
    !points.length ? "No observations in this range." : "Show a series to see its values.";
  $("chart-wrap").dataset.loading = String(loading);
  $("chart-wrap").dataset.empty = String(!hasValues && !loading);
  $("chart-state").textContent = hasValues ? "" : emptyText;
  $("chart-state").hidden = hasValues;
  $("chart-foot-text").textContent = view === "backtest" ?
    (points.length ? `Holdout comparisons · ${fmtDate(start)} – ${fmtDate(end)}` : status) :
    view === "outlook" ? (ready ? `Forecast begins ${fmtDate(forecastStart)} · Dashed lines are estimates` : status) :
      `History · ${fmtDate(state.start)} – ${fmtDate(state.end)}`;
  $("download-chart").disabled = !points.length;
  chart(state.chart);
  if ($("chart-values").open) renderValues();
}

function renderValues() {
  const { points, series } = state.chart ?? { points: [], series: [] };
  const visible = series.filter(item => item.visible);
  const page = points.slice(-60).reverse();
  if (!page.length || !visible.length) {
    $("values-body").textContent = "No plotted values.";
    return;
  }
  $("values-body").innerHTML = `<table><caption>${page.length < points.length ? "Most recent 60 plotted dates. Export CSV for all dates." : "Plotted dates and values in MW"}</caption><thead><tr><th scope="col">Date</th>${visible.map(item => `<th scope="col">${item.label}</th>`).join("")}</tr></thead><tbody>${page.map(row => `<tr><td>${fmtDate(row.day)}</td>${visible.map(item => `<td>${Number.isFinite(row[item.key]) ? decimal.format(row[item.key]) : "—"}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function render() {
  if (!state.rows.length) return;
  const visible = getRange();
  const lead = state.ready?.results[state.lead - 1];
  renderDataset();
  renderStats(visible, lead?.scores);
  renderChart(visible, lead);
  renderScores(lead);
}

$("dataset").addEventListener("change", event => applyDataset(event.target.value));
$("horizon").addEventListener("change", event => {
  state.lead = Number(event.target.value);
  render();
});
document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => selectView(button.dataset.view)));
document.querySelectorAll("[data-range]").forEach(button => button.addEventListener("click", () => {
  if (!state.rows.length) return;
  const range = button.dataset.range;
  if (range === "custom") {
    $("range-start").min = $("range-end").min = iso(state.rows[0].day);
    $("range-start").max = $("range-end").max = iso(state.rows.at(-1).day);
    $("range-start").value = iso(state.start);
    $("range-end").value = iso(state.end);
    setNotice("date-error", "");
    $("date-dialog").showModal();
    return;
  }
  state.range = range;
  resetRange(Number(range));
  render();
}));
$("date-form").addEventListener("submit", event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  const start = dayNumber($("range-start").value), end = dayNumber($("range-end").value);
  if (start > end) { setNotice("date-error", "Start date must be on or before end date."); return; }
  state.start = start;
  state.end = end;
  state.range = "custom";
  if (state.view === "outlook" && end !== state.rows.at(-1).day) state.view = "history";
  $("date-dialog").close();
  render();
});
$("legend").addEventListener("click", event => {
  const button = event.target.closest("[data-series]");
  if (!button) return;
  const key = button.dataset.series;
  state.visibility[key] = !state.visibility[key];
  render();
  $("legend").querySelector(`[data-series="${key}"]`)?.focus({ preventScroll: true });
});
$("chart-values").addEventListener("toggle", () => { if ($("chart-values").open) renderValues(); });
$("download-chart").addEventListener("click", () => {
  const points = state.chart?.points ?? [];
  if (!points.length) return;
  const value = n => Number.isFinite(n) ? n.toFixed(2) : "";
  const rows = points.map(row => [iso(row.day), row.type, value(row.load), value(row.generation), value(row.baseline), value(row.model)].join(","));
  const text = "date,record_type,demand_mw,generation_mw,seasonal_naive_mw,ridge_mw\n" + rows.join("\n") + "\n";
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `gridscope-${state.kind}-${state.view}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
});
$("upload-open").addEventListener("click", () => {
  $("file").value = "";
  setNotice("upload-error", "");
  $("upload-dialog").showModal();
});
$("file").addEventListener("change", () => setNotice("upload-error", ""));
$("import").addEventListener("click", async () => {
  const file = $("file").files[0];
  if (!file) { setNotice("upload-error", "Choose a CSV file to continue."); return; }
  if (file.size > 8 * 1024 * 1024) { setNotice("upload-error", "Choose a CSV file under 8 MB."); return; }
  $("import").disabled = true;
  try {
    const rows = parseCSV(await file.text());
    state.uploaded = { name: file.name, rows };
    if (!$("dataset").querySelector('[value="upload"]')) $("dataset").add(new Option("Uploaded CSV", "upload"));
    $("upload-dialog").close();
    applyDataset("upload");
  } catch (error) { setNotice("upload-error", error.message); }
  finally { $("import").disabled = false; }
});

function navigate() {
  const hash = location.hash || "#overview";
  document.querySelectorAll(".nav-item").forEach(link => {
    if (link.hash === hash) { link.classList.add("selected"); link.setAttribute("aria-current", "location"); }
    else { link.classList.remove("selected"); link.removeAttribute("aria-current"); }
  });
  if (hash === "#forecast") selectView("outlook");
}
window.addEventListener("hashchange", navigate);
document.querySelector('.nav-item[href="#forecast"]').addEventListener("click", () => selectView("outlook"));

async function start() {
  navigate();
  try {
    const response = await fetch("data/grid-daily.csv");
    if (!response.ok) throw new Error("Dataset unavailable");
    state.real = { rows: parseCSV(await response.text()) };
    if (state.kind === "real" && !state.rows.length) applyDataset("real");
  } catch {
    state.realError = "The bundled grid observations could not load. The synthetic demo and CSV import remain available.";
    $("dataset").querySelector('[value="real"]').disabled = true;
    if (!state.rows.length) applyDataset("demo");
    else setNotice("data-error", state.realError);
  }
  try {
    const response = await fetch("data/grid-hourly-max.csv");
    if (!response.ok) throw new Error("Alternate dataset unavailable");
    state.hourly = { rows: parseCSV(await response.text()) };
    $("dataset").querySelector('[value="hourly"]').disabled = false;
  } catch {
    state.realError = [state.realError, "The Power Grid daily maximum dataset could not load."].filter(Boolean).join(" ");
    setNotice("data-error", state.realError);
  }
}
start();
