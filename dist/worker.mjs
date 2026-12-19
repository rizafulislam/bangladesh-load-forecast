import { computeForecast } from "./model.mjs";
self.onmessage = ({ data }) => {
  try { self.postMessage({ result: computeForecast(data) }); }
  catch { self.postMessage({ error: "The forecast could not be calculated for this dataset." }); }
};
