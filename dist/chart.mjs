import { DAY } from "./model.mjs";

const compactDate = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", timeZone: "UTC" });
const yearMonth = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const loadFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

function stepSize(span, ticks) {
  const estimate = span / ticks;
  const magnitude = 10 ** Math.floor(Math.log10(estimate || 1));
  return [1, 2, 2.5, 5, 10].map(n => n * magnitude).find(n => n >= estimate) || 1;
}

export function makeChart(canvas, tooltip) {
  const ctx = canvas.getContext("2d");
  let current = { points: [], series: [], start: 0, end: 0 };
  let layout, active, width, height;
  const draw = () => {
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    if (!width || !height) return;
    const scale = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale);
    if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const { points, series, start, end, forecastStart } = current;
    const chartSeries = series.filter(item => item.visible);
    const values = points.flatMap(point => chartSeries.map(s => point[s.key])).filter(Number.isFinite);
    if (!values.length) {
      layout = null;
      return;
    }
    const low = Math.min(...values), high = Math.max(...values);
    const padding = Math.max((high - low) * 0.07, Math.abs(high) * 0.005, 1);
    const tickStep = stepSize(high - low + padding * 2, 4);
    const lower = Math.max(0, Math.floor((low - padding) / tickStep) * tickStep);
    const upper = Math.ceil((high + padding) / tickStep) * tickStep;
    const left = upper >= 1000000 ? 80 : 56;
    const right = width - 4, top = 28, bottom = height - 36;
    const x = date => start === end ? (left + right) / 2 : left + (date - start) / (end - start) * (right - left);
    const y = value => bottom - (value - lower) / (upper - lower) * (bottom - top);
    layout = { x, y, left, right, top, bottom };

    if (forecastStart != null && end >= forecastStart) {
      const from = x(Math.max(start, forecastStart - 0.5));
      ctx.fillStyle = "#e8ede3";
      ctx.fillRect(from, top, right - from, bottom - top);
      ctx.strokeStyle = "#647a6d";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(from, top);
      ctx.lineTo(from, bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      if (right - from > 68) {
        ctx.font = '650 12px "Source Sans 3", system-ui';
        ctx.fillStyle = "#214f3f";
        ctx.textAlign = "right";
        ctx.fillText("Forecast", right - 7, top - 7);
      }
    }

    ctx.font = '600 13px "Source Sans 3", system-ui';
    ctx.textAlign = "left";
    ctx.fillStyle = "#50564e";
    ctx.fillText("MW", left, top - 8);
    ctx.textAlign = "right";
    ctx.strokeStyle = "#d4d4c9";
    for (let tick = lower; tick <= upper + tickStep / 10; tick += tickStep) {
      const line = y(tick);
      ctx.beginPath();
      ctx.moveTo(left, line);
      ctx.lineTo(right, line);
      ctx.stroke();
      ctx.fillText(loadFormat.format(tick), left - 8, line + 4);
    }
    const labelCount = Math.min(Math.max(1, end - start + 1), Math.max(2, Math.floor((right - left) / 93)));
    const format = end - start > 335 ? yearMonth : compactDate;
    for (let i = 0; i < labelCount; i++) {
      const date = labelCount === 1 ? start : Math.round(start + (end - start) * i / (labelCount - 1));
      ctx.textAlign = labelCount === 1 ? "center" : i === 0 ? "left" : i === labelCount - 1 ? "right" : "center";
      ctx.fillText(format.format(date * DAY), x(date), bottom + 22);
    }

    const trace = (segment, key) => {
      ctx.beginPath();
      ctx.moveTo(x(segment[0].day), y(segment[0][key]));
      for (const point of segment.slice(1)) ctx.lineTo(x(point.day), y(point[key]));
    };
    for (const item of chartSeries) {
      const segments = [];
      let segment = [];
      for (const point of points) {
        const previous = segment.at(-1);
        if (previous && (point.day - previous.day > 1 || !Number.isFinite(point[item.key]))) {
          segments.push(segment);
          segment = [];
        }
        if (Number.isFinite(point[item.key])) segment.push(point);
      }
      if (segment.length) segments.push(segment);
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.width ?? 2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      for (const run of segments) {
        if (run.length === 1) {
          ctx.beginPath();
          ctx.arc(x(run[0].day), y(run[0][item.key]), 3, 0, 2 * Math.PI);
          ctx.fillStyle = item.color;
          ctx.fill();
          continue;
        }
        if (item.fill) {
          trace(run, item.key);
          ctx.lineTo(x(run.at(-1).day), bottom);
          ctx.lineTo(x(run[0].day), bottom);
          ctx.closePath();
          ctx.fillStyle = "#214f3f13";
          ctx.fill();
        }
        ctx.setLineDash(item.dash || []);
        trace(run, item.key);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    if (active == null || !points[active]) return;
    const point = points[active], marker = x(point.day);
    ctx.strokeStyle = "#50564e";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marker, top);
    ctx.lineTo(marker, bottom);
    ctx.stroke();
    for (const item of chartSeries) {
      if (!Number.isFinite(point[item.key])) continue;
      ctx.beginPath();
      ctx.arc(marker, y(point[item.key]), 3.5, 0, 2 * Math.PI);
      ctx.fillStyle = item.color;
      ctx.fill();
    }
  };

  const show = index => {
    active = index;
    draw();
    if (active == null || !layout) {
      tooltip.hidden = true;
      canvas.setAttribute("aria-label", "Daily demand chart. Use left and right arrow keys to inspect values.");
      return;
    }
    const point = current.points[active];
    const output = current.series.filter(s => s.visible && Number.isFinite(point[s.key]));
    const spoken = [];
    const date = document.createElement("strong");
    date.textContent = fullDate.format(point.day * DAY);
    tooltip.replaceChildren(date);
    for (const item of output) {
      const line = document.createElement("div");
      line.textContent = `${item.label} · ${loadFormat.format(point[item.key])} MW`;
      tooltip.append(line);
      spoken.push(line.textContent);
    }
    tooltip.hidden = false;
    const marker = layout.x(point.day);
    const position = marker + 12 + tooltip.offsetWidth < width ? marker + 12 : marker - tooltip.offsetWidth - 12;
    tooltip.style.left = `${Math.max(0, position)}px`;
    tooltip.style.top = `${layout.top + 10}px`;
    canvas.setAttribute("aria-label", `${[date.textContent, ...spoken].join(". ")}. Use left and right arrow keys to inspect values.`);
  };

  const hasVisibleData = point => current.series.some(s => s.visible && Number.isFinite(point[s.key]));
  canvas.addEventListener("pointermove", event => {
    if (!layout) return;
    const location = event.clientX - canvas.getBoundingClientRect().left;
    if (location < layout.left || location > layout.right) { show(null); return; }
    let best = null, distance = Infinity;
    for (const [index, point] of current.points.entries()) {
      const delta = Math.abs(layout.x(point.day) - location);
      if (delta < distance && hasVisibleData(point)) { best = index; distance = delta; }
    }
    show(best);
  });
  canvas.addEventListener("pointerleave", () => show(null));
  canvas.addEventListener("blur", () => show(null));
  canvas.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Escape") { show(null); return; }
    const available = current.points.map((point, index) => hasVisibleData(point) ? index : -1).filter(i => i >= 0);
    if (!available.length) return;
    const index = available.indexOf(active);
    const max = available.length - 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? max :
      event.key === "ArrowLeft" ? (index < 0 ? max : Math.max(index - 1, 0)) : Math.min(index + 1, max);
    show(available[next]);
  });
  new ResizeObserver(() => show(null)).observe(canvas);
  document.fonts.ready.then(draw);
  return settings => { current = settings; show(null); };
}
