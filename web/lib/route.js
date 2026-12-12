// Road routes between stops, from the public OSRM demo server (no key needed).
// Results are cached on disk, requests go one at a time, and any failure
// returns null so the map falls back to a straight line.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "routecache.json");
const cache = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
let dirty = false;
setInterval(() => { if (dirty) { fs.writeFileSync(FILE, JSON.stringify(cache)); dirty = false; } }, 5000).unref();

const OSRM = process.env.OSRM_URL || "https://router.project-osrm.org";
const r5 = (n) => Math.round(n * 1e5) / 1e5;
let queue = Promise.resolve();
let last = 0;

async function fetchLeg(a, b) {
  const wait = Math.max(0, last + 1000 - Date.now()); // about one request a second
  if (wait) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const url = `${OSRM}/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: { "User-Agent": "food-truck-finder-hackathon/0.1" }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`OSRM ${res.status}`);
  const j = await res.json();
  const r = j.routes?.[0];
  if (j.code !== "Ok" || !r) throw new Error(`OSRM ${j.code}`);
  return { path: r.geometry.coordinates.map(([lon, lat]) => [r5(lat), r5(lon)]), meters: Math.round(r.distance), seconds: Math.round(r.duration) };
}

/** One leg from a to b ([lat, lon] each). Returns {path, meters, seconds} or null. */
export function roadLeg(a, b) {
  const key = [a[0], a[1], b[0], b[1]].map((n) => n.toFixed(4)).join(",");
  if (key in cache) return Promise.resolve(cache[key]);
  if (Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4) return Promise.resolve(null);
  const job = queue.then(() => fetchLeg(a, b)).then(
    (leg) => { cache[key] = leg; dirty = true; return leg; },
    () => null, // don't cache failures; try again next time
  );
  queue = job;
  return job;
}
