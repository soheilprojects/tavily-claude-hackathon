// Tiny JSON file store. Good enough for a hackathon demo; swap for a DB later.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(here, "..", "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

function load(name, fallback) {
  const file = path.join(DATA_DIR, name);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function save(name, value) {
  const file = path.join(DATA_DIR, name);
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export const db = {
  trucks: load("trucks.json", {}),
  follows: load("follows.json", {}), // { [clientId]: { trucks: {id:true}, home:{lat,lon}, work:{lat,lon} } }
  geocache: load("geocache.json", {}),
  saveTrucks() { save("trucks.json", this.trucks); },
  saveFollows() { save("follows.json", this.follows); },
  saveGeocache() { save("geocache.json", this.geocache); },
};

export function slugify(s) {
  return String(s || "truck").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "truck";
}

/**
 * Merge stops into a truck without ever deleting old ones, so the route
 * history keeps growing even when a source only shows upcoming stops.
 */
export function mergeStops(truck, stops) {
  truck.stops = truck.stops || {};
  let added = 0;
  for (const s of stops) {
    const key = `${s.start}|${(s.address || s.place || "").toLowerCase().replace(/\s+/g, " ").trim()}`;
    if (!truck.stops[key]) added++;
    truck.stops[key] = { ...(truck.stops[key] || {}), ...s };
  }
  return added;
}
