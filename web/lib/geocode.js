// Turn stop addresses into map coordinates with OpenStreetMap's Nominatim.
// Results are cached on disk, and requests are spaced 1.1 s apart to respect
// Nominatim's usage policy.
import { db } from "./store.js";

let last = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function geocode(query) {
  const q = String(query || "").replace(/,?\s*\.\.\.$/, "").trim();
  if (!q) return null;
  if (q in db.geocache) return db.geocache[q];

  const wait = last + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();

  const url = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({
    q: /seattle|bellevue|wa\b|washington/i.test(q) ? q : `${q}, Seattle, WA`,
    format: "jsonv2",
    limit: "1",
    countrycodes: "us",
  });
  let hit = null;
  try {
    const res = await fetch(url, { headers: { "User-Agent": "food-truck-finder-hackathon/0.1" } });
    if (res.ok) {
      const rows = await res.json();
      if (rows[0]) hit = { lat: Number(rows[0].lat), lon: Number(rows[0].lon) };
    }
  } catch {
    hit = null;
  }
  db.geocache[q] = hit;
  db.saveGeocache();
  return hit;
}

export async function geocodeStops(truck) {
  for (const s of Object.values(truck.stops || {})) {
    if (s.lat != null) continue;
    let hit = await geocode(s.address);
    // Some calendars put the business name first; retry with just the street part.
    if (!hit && s.address && s.address.includes(",")) {
      hit = await geocode(s.address.split(",").slice(1).join(","));
    }
    if (!hit && s.place) hit = await geocode(s.place);
    if (hit) { s.lat = hit.lat; s.lon = hit.lon; }
  }
}
