// GitHub Pages has no server, so the static build answers /api calls from
// snapshot files (data/trucks.json, data/routes.json). Features that need the
// server (adding trucks, Tavily search, refresh) say so instead.
// Loaded only when <html data-static="1">, which the static build sets.
const real = window.fetch.bind(window);
const routes = real("data/routes.json").then((r) => r.json()).catch(() => ({}));
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
const key = (a, b) => [a[0], a[1], b[0], b[1]].map((n) => n.toFixed(4)).join(",");

window.fetch = async (url, opts = {}) => {
  if (typeof url !== "string" || !url.startsWith("/api/")) return real(url, opts);
  const body = opts.body ? JSON.parse(opts.body) : {};
  if (url === "/api/trucks") return real("data/trucks.json");
  if (url === "/api/status") return json({ tavily: false, claude: false, static: true });
  if (url === "/api/route") {
    const c = await routes, pts = body.points || [];
    return json({ legs: pts.slice(1).map((b, i) => c[key(pts[i], b)] || null) });
  }
  if (url === "/api/geocode") {
    const q = String(body.q || "");
    const u = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q: /seattle|bellevue|wa\b/i.test(q) ? q : `${q}, Seattle, WA`, format: "jsonv2", limit: "1", countrycodes: "us" });
    const rows = await real(u).then((r) => r.json()).catch(() => []);
    return json(rows[0] ? { lat: Number(rows[0].lat), lon: Number(rows[0].lon) } : {});
  }
  if (url === "/api/follow" || url === "/api/profile") return json({ ok: true });
  if (url.endsWith("/dashboard")) return json({ followers: 0, areas: [], static: true });
  return json({ error: "This needs the live server. The GitHub Pages site is a read-only snapshot; run the app locally (cd web && npm start) to add or refresh trucks." }, 503);
};
