// Food Truck Finder web server. API keys stay here; the browser only talks to /api.
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, "..", ".env"), quiet: true });
dotenv.config({ path: path.join(here, ".env"), quiet: true });

const { db } = await import("./lib/store.js");
const { ingestTruck, refreshSchedules } = await import("./lib/ingest.js");
const { discoverTruckSites } = await import("./lib/tavily.js");
const { geocode } = await import("./lib/geocode.js");
const { claudeEnabled } = await import("./lib/claude.js");
const { roadLeg } = await import("./lib/route.js");
const { todayAlerts } = await import("./lib/notify.js");

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(here, "public"), { setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") }));

app.get("/api/status", (req, res) => {
  res.json({ tavily: Boolean(process.env.TAVILY_API_KEY), claude: claudeEnabled(), trucks: Object.keys(db.trucks).length });
});

app.get("/api/trucks", (req, res) => {
  const followers = followerCounts();
  res.json(Object.values(db.trucks).map((t) => ({
    ...t,
    stops: Object.values(t.stops || {}).sort((a, b) => a.start.localeCompare(b.start)),
    followers: followers[t.id] || 0,
  })));
});

// Intake form and seeding: streams progress lines, then the truck, as NDJSON.
app.post("/api/trucks/ingest", async (req, res) => {
  const url = String(req.body?.url || "").trim();
  let parsed;
  try {
    parsed = new URL(/^https?:\/\//.test(url) ? url : `https://${url}`);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error();
  } catch {
    return res.status(400).json({ error: "That doesn't look like a website address." });
  }
  res.setHeader("Content-Type", "application/x-ndjson");
  const send = (obj) => res.write(JSON.stringify(obj) + "\n");
  try {
    const truck = await ingestTruck(parsed.href, { log: (msg) => send({ log: msg }), submittedBy: req.body?.owner ? "owner" : "search" });
    send({ truck: { ...truck, stops: Object.values(truck.stops).sort((a, b) => a.start.localeCompare(b.start)) } });
  } catch (e) {
    send({ error: e.message });
  }
  res.end();
});

app.post("/api/trucks/:id/refresh", async (req, res) => {
  const truck = db.trucks[req.params.id];
  if (!truck) return res.status(404).json({ error: "Unknown truck" });
  try {
    const added = await refreshSchedules(truck);
    res.json({ added });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Seed step: find candidate truck websites with Tavily search.
app.post("/api/discover", async (req, res) => {
  try {
    const known = new Set(Object.values(db.trucks).filter((t) => t.website).map((t) => new URL(t.website).origin));
    const sites = await discoverTruckSites();
    res.json(sites.filter((s) => !known.has(new URL(s.url).origin)));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Road-following paths for a list of points: one leg per consecutive pair.
app.post("/api/route", async (req, res) => {
  const pts = (Array.isArray(req.body?.points) ? req.body.points : [])
    .filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).slice(0, 20);
  const legs = [];
  for (let i = 1; i < pts.length; i++) legs.push(await roadLeg(pts[i - 1], pts[i]));
  res.json({ legs });
});

app.post("/api/geocode", async (req, res) => {
  const hit = await geocode(String(req.body?.q || "").slice(0, 200));
  res.json(hit || {});
});

// Follows. Home and Work are rounded to about 1 km before they are stored,
// so the vendor dashboard only ever sees neighborhoods.
const round = (p) => (p && Number.isFinite(p.lat) ? { lat: Math.round(p.lat * 100) / 100, lon: Math.round(p.lon * 100) / 100 } : null);

app.post("/api/follow", (req, res) => {
  const { clientId, truckId, on, home, work } = req.body || {};
  if (!clientId || !db.trucks[truckId]) return res.status(400).json({ error: "Missing clientId or unknown truck" });
  const f = (db.follows[clientId] ||= { trucks: {} });
  f.trucks[truckId] = Boolean(on);
  f.home = round(home) || f.home || null;
  f.work = round(work) || f.work || null;
  db.saveFollows();
  res.json({ ok: true, followers: followerCounts()[truckId] || 0 });
});

app.post("/api/profile", (req, res) => {
  const { clientId, home, work } = req.body || {};
  if (!clientId) return res.status(400).json({ error: "Missing clientId" });
  const f = (db.follows[clientId] ||= { trucks: {} });
  f.home = round(home);
  f.work = round(work);
  db.saveFollows();
  res.json({ ok: true });
});

// Alerts: followed trucks parking near your places today. Exact places come in
// with the request and are used only to answer it; they are never stored.
const PLACE_LABELS = new Set(["Home", "Work", "You"]);
app.post("/api/alerts", (req, res) => {
  const { clientId, places, radius } = req.body || {};
  if (!clientId || typeof clientId !== "string") return res.status(400).json({ error: "Missing clientId" });
  const f = db.follows[clientId];
  const followIds = Object.entries(f?.trucks || {}).filter(([, on]) => on).map(([id]) => id);
  let pts = (Array.isArray(places) ? places : [])
    .filter((p) => p && PLACE_LABELS.has(p.label) && Number.isFinite(p.lat) && Number.isFinite(p.lon)
      && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180)
    .slice(0, 3)
    .map(({ label, lat, lon }) => ({ label, lat, lon }));
  if (!Array.isArray(places)) pts = [["Home", f?.home], ["Work", f?.work]].filter(([, p]) => p).map(([label, p]) => ({ label, ...p }));
  const r = Math.min(5, Math.max(0.25, Number(radius) || 1.5));
  const alerts = todayAlerts({ trucks: Object.values(db.trucks), followIds, places: pts, radius: r });
  res.json({ alerts, following: followIds.length, places: pts.length });
});

const HOODS = [
  ["Downtown", 47.6062, -122.3321], ["South Lake Union", 47.6235, -122.3366], ["Capitol Hill", 47.6253, -122.3222],
  ["Belltown", 47.6152, -122.3467], ["Queen Anne", 47.6370, -122.3570], ["Fremont", 47.6510, -122.3500],
  ["Ballard", 47.6687, -122.3847], ["Wallingford", 47.6610, -122.3340], ["U District", 47.6614, -122.3131],
  ["Greenwood", 47.6905, -122.3550], ["Lake City", 47.7190, -122.2950], ["Pioneer Square", 47.6015, -122.3343],
  ["SoDo", 47.5800, -122.3350], ["Georgetown", 47.5480, -122.3210], ["West Seattle", 47.5650, -122.3870],
  ["Columbia City", 47.5600, -122.2860], ["Beacon Hill", 47.5680, -122.3080], ["Bellevue", 47.6101, -122.2015],
  ["Kirkland", 47.6769, -122.2060], ["Redmond", 47.6740, -122.1215],
];
function nearestHood(p) {
  let best = null, bestD = Infinity;
  for (const [n, lat, lon] of HOODS) {
    const d = (lat - p.lat) ** 2 + ((lon - p.lon) * 0.67) ** 2;
    if (d < bestD) { bestD = d; best = n; }
  }
  return best;
}

function followerCounts() {
  const counts = {};
  for (const f of Object.values(db.follows)) {
    for (const [id, on] of Object.entries(f.trucks || {})) if (on) counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}

app.get("/api/trucks/:id/dashboard", (req, res) => {
  const truck = db.trucks[req.params.id];
  if (!truck) return res.status(404).json({ error: "Unknown truck" });
  const areas = {};
  let followers = 0;
  for (const f of Object.values(db.follows)) {
    if (!f.trucks?.[truck.id]) continue;
    followers++;
    for (const [kind, p] of [["Home", f.home], ["Work", f.work]]) {
      if (!p) continue;
      const n = nearestHood(p);
      const a = (areas[n] ||= { name: n, Home: 0, Work: 0, lat: 0, lon: 0, n: 0 });
      a[kind]++;
      a.lat += p.lat; a.lon += p.lon; a.n++;
    }
  }
  res.json({
    followers,
    areas: Object.values(areas).map((a) => ({ name: a.name, home: a.Home, work: a.Work, lat: a.lat / a.n, lon: a.lon / a.n })).sort((a, b) => b.home + b.work - (a.home + a.work)),
  });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`Food Truck Finder running at http://localhost:${PORT}`);
  if (!process.env.TAVILY_API_KEY) console.log("TAVILY_API_KEY is not set: search and site reading are off.");
  if (!claudeEnabled()) console.log("ANTHROPIC_API_KEY is not set: Claude parsing and image reading are off.");
});
