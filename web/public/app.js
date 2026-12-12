// Food Truck Finder front end. Plain JS + Leaflet; all data comes from /api.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : "");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SEATTLE = [47.6205, -122.3493];

// ---------- local state ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("ftf:" + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem("ftf:" + k, JSON.stringify(v)); },
};
let clientId = store.get("clientId", null);
if (!clientId) { clientId = crypto.randomUUID(); store.set("clientId", clientId); }

const state = {
  trucks: [],
  q: "",
  when: "week",
  day: DAYS[(new Date().getDay() + 1) % 7],
  cuisine: "All",
  vegan: false,
  gf: false,
  sel: null,
  route: true,
  showAllPast: false,
  follows: store.get("follows", {}),
  profile: store.get("profile", { radius: 1.5 }),
};

// ---------- time helpers ----------
const fmtTime = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(":00", "");
const sameDay = (a, b) => a.toDateString() === b.toDateString();
function fmtDate(d) {
  const now = new Date();
  if (sameDay(d, now)) return "Today";
  const tmr = new Date(now); tmr.setDate(now.getDate() + 1);
  if (sameDay(d, tmr)) return "Tomorrow";
  return `${DAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`;
}
const timeRange = (s) => `${fmtTime(new Date(s.start))}${s.end ? " to " + fmtTime(new Date(s.end)) : ""}`;

function milesBetween(a, b) {
  if (!a || !b) return null;
  const R = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Work out where a truck is now / next from its stops.
function decorate(t) {
  const now = Date.now();
  const stops = (t.stops || []).map((s) => ({ ...s, t0: Date.parse(s.start), t1: s.end ? Date.parse(s.end) : Date.parse(s.start) + 3 * 3600e3 }));
  const cur = stops.find((s) => s.t0 <= now && now <= s.t1) || null;
  const upcoming = stops.filter((s) => s.t0 > now);
  const past = stops.filter((s) => s.t1 < now);
  const next = upcoming[0] || null;
  const here = cur || next || past[past.length - 1] || null;
  const weekEnd = now + 7 * 864e5;
  const today = new Date();
  let status, open = false;
  if (cur) { open = true; status = `Open now, until ${fmtTime(new Date(cur.t1))}`; }
  else if (next && sameDay(new Date(next.t0), today)) status = `Opens ${fmtTime(new Date(next.t0))} today`;
  else if (next) status = `Next stop ${fmtDate(new Date(next.t0))} ${fmtTime(new Date(next.t0))}`;
  else status = "No upcoming stops posted";
  const p = state.profile;
  const loc = here && here.lat != null ? { lat: here.lat, lon: here.lon } : null;
  return {
    ...t, stopsX: stops, cur, next, here, past, upcoming, open, status, loc,
    today: Boolean(cur) || upcoming.some((s) => sameDay(new Date(s.t0), today)),
    week: Boolean(cur) || upcoming.some((s) => s.t0 < weekEnd),
    weekdays: new Set(upcoming.filter((s) => s.t0 < weekEnd).map((s) => DAYS[new Date(s.t0).getDay()])),
    distWork: milesBetween(p.workLoc, loc),
    distHome: milesBetween(p.homeLoc, loc),
  };
}

function fits(t) {
  const q = state.q.trim().toLowerCase();
  if (q) {
    const hay = [t.name, ...(t.cuisines || []), t.here?.place, t.here?.address, ...(t.menu || []).map((m) => m.item)].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (state.cuisine !== "All" && !(t.cuisines || []).includes(state.cuisine)) return false;
  if (state.vegan && !t.vegan) return false;
  if (state.gf && !t.glutenFree) return false;
  if (state.when === "now") return t.open;
  if (state.when === "today") return t.today;
  if (state.when === "week") return t.week;
  if (state.when === "day") return t.weekdays.has(state.day);
  return true; // "any"
}

// ---------- icons ----------
const CUISINE_ICON = {
  Sandwiches: '<path d="M3 11l9-6 9 6M4 11h16v3H4zM5 14v4h14v-4"/>',
  Mexican: '<path d="M3 16a9 9 0 0 1 18 0zM7 12l1 1M12 10v1M16 12l-1 1"/>',
  Korean: '<path d="M4 11h16a8 8 0 0 1-16 0zM9 4l3 6M15 4l-3 6"/>',
  Vietnamese: '<path d="M4 11h16a8 8 0 0 1-16 0zM8 7c0-2 2-2 2-4M13 7c0-2 2-2 2-4"/>',
  Japanese: '<path d="M4 11h16a8 8 0 0 1-16 0zM9 4l3 6M15 4l-3 6"/>',
  BBQ: '<path d="M5 9h14l-2 6H7zM9 15l-2 5M15 15l2 5M9 6c0-1 1-1 1-3M13 6c0-1 1-1 1-3"/>',
  Burgers: '<path d="M4 10a8 5 0 0 1 16 0zM4 13h16M5 16h14a2 2 0 0 1-2 3H7a2 2 0 0 1-2-3z"/>',
  Pizza: '<path d="M12 21L3 6a14 14 0 0 1 18 0zM9 10h.01M14 9h.01M12 14h.01"/>',
  Desserts: '<path d="M8 11a4 4 0 0 1 8 0M7 11h10l-5 10z"/>',
  Coffee: '<path d="M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM16 11h2a2 2 0 0 1 0 4h-2M9 3v3M12 3v3"/>',
};
const TRUCK_ICON = '<path d="M3 16V7h11v9M14 10h4l3 3v3h-7"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>';
const PALETTE = ["#C2410C", "#0F766E", "#7C3AED", "#B45309", "#1D4ED8", "#BE185D", "#15803D", "#475569"];
function thumb(t) {
  const c = PALETTE[[...t.name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % PALETTE.length];
  const icon = CUISINE_ICON[(t.cuisines || [])[0]] || TRUCK_ICON;
  return `<span class="thumb" style="background:${c}" aria-hidden="true"><svg viewBox="0 0 24 24">${icon}</svg></span>`;
}
function stars(rating) {
  const out = [];
  for (let i = 1; i <= 5; i++) {
    const fill = Math.max(0, Math.min(1, rating - (i - 1)));
    const id = `g${i}${Math.random().toString(36).slice(2, 7)}`;
    out.push(`<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="${id}"><stop offset="${fill * 100}%" stop-color="var(--star)"/><stop offset="${fill * 100}%" stop-color="#E5E7EB"/></linearGradient></defs><path fill="url(#${id})" d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z"/></svg>`);
  }
  return `<span class="star-row">${out.join("")}</span>`;
}

// ---------- map ----------
const map = L.map("map", { zoomControl: false }).setView(SEATTLE, 12);
L.control.zoom({ position: "bottomright" }).addTo(map);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const pinLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const placeLayer = L.layerGroup().addTo(map);
let didFit = false;

function drawMap(list) {
  pinLayer.clearLayers();
  routeLayer.clearLayers();
  const sel = state.sel && list.find((t) => t.id === state.sel);
  const showRoute = sel && state.route;
  $("#legend-route").hidden = !showRoute;

  if (showRoute) {
    const past = sel.past.filter((s) => s.lat != null).slice(-6);
    const next = sel.upcoming.filter((s) => s.lat != null).slice(0, 6);
    const pastPts = past.map((s) => [s.lat, s.lon]);
    const nextPts = (sel.cur && sel.cur.lat != null ? [[sel.cur.lat, sel.cur.lon]] : pastPts.slice(-1)).concat(next.map((s) => [s.lat, s.lon]));
    const curPt = sel.cur && sel.cur.lat != null ? [[sel.cur.lat, sel.cur.lon]] : [];
    L.polyline(pastPts.concat(curPt), { color: "#94A3B8", weight: 4, dashArray: "2 9", lineCap: "round" }).addTo(routeLayer);
    L.polyline(nextPts, { color: "#C2410C", weight: 5 }).addTo(routeLayer);
    past.forEach((s) => L.marker([s.lat, s.lon], { icon: L.divIcon({ html: '<div class="stop-dot past"></div>' }) }).bindTooltip(`${fmtDate(new Date(s.t0))} · ${esc(s.place)}`).addTo(routeLayer));
    next.forEach((s, i) => L.marker([s.lat, s.lon], { icon: L.divIcon({ html: `<div class="stop-dot">${i + 1}</div>` }) }).bindTooltip(`${fmtDate(new Date(s.t0))} · ${esc(s.place)} · ${timeRange(s)}`).addTo(routeLayer));
    const all = pastPts.concat(nextPts);
    if (all.length) map.fitBounds(L.latLngBounds(all).pad(0.2), { paddingTopLeft: [20, 70] });
  }

  const pins = showRoute ? [sel] : list;
  for (const t of pins) {
    if (!t.loc) continue;
    const icon = L.divIcon({ html: `<div class="pin${t.id === state.sel ? " sel" : ""}"><i class="dot ${t.open ? "dot-open" : "dot-later"}"></i>${esc(t.name)}</div>` });
    L.marker([t.loc.lat, t.loc.lon], { icon, zIndexOffset: t.id === state.sel ? 1000 : 0 }).on("click", () => select(t.id)).addTo(pinLayer);
  }
  if (!didFit && !showRoute && list.some((t) => t.loc)) {
    map.fitBounds(L.latLngBounds(list.filter((t) => t.loc).map((t) => [t.loc.lat, t.loc.lon])).pad(0.4), { maxZoom: 13 });
    didFit = true;
  }
}

function drawPlaces() {
  placeLayer.clearLayers();
  const p = state.profile;
  for (const [label, loc] of [["Work", p.workLoc], ["Home", p.homeLoc]]) {
    if (!loc) continue;
    L.marker([loc.lat, loc.lon], { icon: L.divIcon({ html: `<div class="place-pin">${label}</div>` }), interactive: false }).addTo(placeLayer);
  }
  const center = p.workLoc || p.homeLoc;
  if (center) {
    L.circle([center.lat, center.lon], { radius: (p.radius || 1.5) * 1609.34, color: "#0F766E", weight: 2, dashArray: "4 6", fillOpacity: 0.06 }).addTo(placeLayer);
  }
}

// ---------- list + details ----------
function render() {
  const all = state.trucks.map(decorate);
  const list = all.filter(fits).sort((a, b) => (a.distWork ?? 99) - (b.distWork ?? 99) || Number(b.open) - Number(a.open) || a.name.localeCompare(b.name));
  $("#result-label").textContent = `${list.length} ${list.length === 1 ? "truck" : "trucks"}`;
  $("#sort-label").textContent = state.profile.workLoc ? "sorted by distance from Work" : "add Work in Profile to sort by distance";
  $("#truck-list").innerHTML = list.length
    ? list.map((t) => `
      <button class="truck-row${t.id === state.sel ? " selected" : ""}" data-id="${esc(t.id)}">
        ${thumb(t)}
        <span class="row-body">
          <span class="row-top"><span class="row-name">${esc(t.name)}</span>${t.distWork != null ? `<span class="row-dist">${t.distWork.toFixed(1)} mi</span>` : ""}</span>
          <span class="row-sub">${esc((t.cuisines || []).join(", ") || "Food truck")}${t.here ? " · " + esc(t.here.place) : ""}</span>
          <span class="tags"><span class="status${t.open ? " open" : ""}">${esc(t.status)}</span>${t.vegan ? '<span class="tag">Vegan options</span>' : ""}${t.glutenFree ? '<span class="tag">Gluten free</span>' : ""}</span>
        </span>
      </button>`).join("")
    : `<div class="empty">${state.trucks.length ? "No trucks match these filters. Try “This week” or clear a dietary filter." : "No trucks yet. Add one under For truck owners."}</div>`;
  const hidden = state.when !== "any" ? all.filter((t) => !t.upcoming.length && !t.cur).length : 0;
  if (hidden) $("#truck-list").insertAdjacentHTML("beforeend", `<button class="more-btn" style="padding:10px" data-when-any>${hidden} more ${hidden === 1 ? "truck hasn't" : "trucks haven't"} posted a schedule we can read yet. Show all</button>`);

  const sel = state.sel && all.find((t) => t.id === state.sel);
  renderDetail(sel);
  drawMap(sel && !list.includes(sel) ? list.concat(sel) : list);
  renderFollowing(all);
  $("#follow-count").textContent = Object.values(state.follows).filter(Boolean).length;
}

function renderDetail(t) {
  const el = $("#detail");
  if (!t) { el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  const following = Boolean(state.follows[t.id]);
  const target = t.cur || t.next || t.here;
  const dirUrl = target ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target.address || target.place)}` : "";
  // Chronological: recent past stops, where it is now, then what's next.
  const pastShown = state.showAllPast ? t.past : t.past.slice(-4);
  const timeline = [
    ...pastShown.map((s) => ({ s, kind: "past", tag: "Visited" })),
    ...(t.cur ? [{ s: t.cur, kind: "cur", tag: "Here now" }] : []),
    ...t.upcoming.slice(0, 8).map((s) => ({ s, kind: "next", tag: "Planned" })),
  ];
  const links = [
    ["Website", t.website], ["Order online", t.orderUrl], ["Instagram", t.socials?.instagram], ["Facebook", t.socials?.facebook],
    ["Yelp", t.socials?.yelp], ["Google Maps", `https://www.google.com/maps/search/${encodeURIComponent(t.name + " food truck Seattle")}`],
    ["Foursquare", t.socials?.foursquare], ["Nextdoor", t.socials?.nextdoor], ["X", t.socials?.twitter], ["TikTok", t.socials?.tiktok],
  ].filter(([, u]) => safeUrl(u));

  el.innerHTML = `
    <div class="detail-head">
      <div>
        <div class="eyebrow">${esc((t.cuisines || []).join(" · ") || "Food truck")}</div>
        <h1>${esc(t.name)}</h1>
        <div class="stars">${t.rating
          ? `<span class="score">${t.rating.toFixed(1)}</span>${stars(t.rating)}<span>(${t.reviews ?? "?"}) <a href="${esc(safeUrl(t.ratingSource))}" target="_blank" rel="noopener">source</a></span>`
          : `${stars(0)}<span>No rating found yet</span>`}</div>
      </div>
      <button class="icon-btn" id="close-detail" aria-label="Close details"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#14161A" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
    </div>
    <div class="actions">
      ${dirUrl ? `<a class="action primary" href="${esc(dirUrl)}" target="_blank" rel="noopener"><span class="circle"><svg viewBox="0 0 24 24"><path d="M12 2l10 10-10 10L2 12zM9 14v-3h5M12 8.5l2.5 2.5-2.5 2.5"/></svg></span>Directions</a>` : ""}
      <button class="action${following ? " on" : ""}" id="follow-btn" aria-pressed="${following}"><span class="circle"><svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg></span>${following ? "Following" : "Follow"}</button>
      ${safeUrl(t.website) ? `<a class="action" href="${esc(t.website)}" target="_blank" rel="noopener"><span class="circle"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg></span>Website</a>` : ""}
      ${t.phone ? `<a class="action" href="tel:${esc(t.phone.replace(/[^\d+]/g, ""))}"><span class="circle"><svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg></span>Call</a>` : ""}
    </div>
    <div class="status-card${t.open ? "" : " closed"}">
      <div class="strong">${esc(t.status)}</div>
      ${target ? `<div>${esc(target.place)}${target.address && target.address !== target.place ? `<div class="muted small">${esc(target.address)}</div>` : ""}</div>` : ""}
      ${t.distWork != null || t.distHome != null ? `<div class="muted small">${[t.distWork != null ? `${t.distWork.toFixed(1)} mi from Work` : "", t.distHome != null ? `${t.distHome.toFixed(1)} mi from Home` : ""].filter(Boolean).join(" · ")}</div>` : ""}
    </div>
    ${t.description ? `<p class="muted" style="margin:0">${esc(t.description)}</p>` : ""}
    <div>
      <div class="section-head">
        <h2>Route: where it's been and where it's going</h2>
        <button class="toggle" id="route-btn" aria-pressed="${state.route}">${state.route ? "Hide on map" : "Show on map"}</button>
      </div>
      <div class="timeline">${timeline.length ? timeline.map(({ s, kind, tag }) => `
        <div class="stop ${kind}">
          <div class="rail"><div class="node"></div></div>
          <div class="stop-body">
            <div style="min-width:0"><div class="stop-title">${fmtDate(new Date(s.t0))} · ${esc(s.place)}</div><div class="stop-sub">${timeRange(s)}${s.address ? " · " + esc(s.address) : ""}</div></div>
            <span class="stop-tag">${tag}</span>
          </div>
        </div>`).join("") : '<div class="muted small">No stops found on this truck\'s site yet.</div>'}</div>
      ${t.past.length > 4 ? `<button class="more-btn" id="past-btn">${state.showAllPast ? "Show fewer past stops" : `Show full history (${t.past.length} past stops)`}</button>` : ""}
    </div>
    ${(t.menu || []).length ? `
    <div>
      <h2 style="margin-bottom:6px">Menu highlights</h2>
      ${t.menu.slice(0, 8).map((m) => `<div class="menu-item"><span>${esc(m.item)} ${m.vegan ? '<span class="tag">V</span>' : ""}${m.glutenFree ? '<span class="tag">GF</span>' : ""}</span><span class="muted">${esc(m.price)}</span></div>`).join("")}
      ${t.menu.length > 8 ? `<div class="muted small" style="margin-top:6px">+${t.menu.length - 8} more items</div>` : ""}
    </div>` : ""}
    ${links.length ? `<div><h2 style="margin-bottom:8px">Find them online</h2><div class="links">${links.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${n}</a>`).join("")}</div></div>` : ""}
    <div class="sources">
      <div class="eyebrow" style="color:var(--muted);margin-bottom:6px">Where this info came from</div>
      ${(t.sources || []).map((s) => `<div class="src"><span><a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${esc(s.src)}</a> · ${esc(s.field)}</span><span class="muted" style="white-space:nowrap">${ago(s.when)}</span></div>`).join("")}
      <button class="more-btn" id="refresh-btn">Refresh schedule now</button>
    </div>`;

  $("#close-detail").onclick = () => { state.sel = null; render(); };
  $("#follow-btn").onclick = () => toggleFollow(t.id);
  $("#route-btn").onclick = () => { state.route = !state.route; render(); };
  const pb = $("#past-btn"); if (pb) pb.onclick = () => { state.showAllPast = !state.showAllPast; render(); };
  $("#refresh-btn").onclick = async (e) => {
    e.target.textContent = "Refreshing…";
    const r = await fetch(`/api/trucks/${encodeURIComponent(t.id)}/refresh`, { method: "POST" }).then((x) => x.json()).catch(() => ({}));
    e.target.textContent = r.error ? `Refresh failed: ${r.error}` : `Refreshed, ${r.added ?? 0} new stops`;
    await loadTrucks();
  };
}

function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(m)) return "";
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} hr ago`;
  return `${Math.round(m / 1440)} days ago`;
}

function select(id) {
  state.sel = id;
  state.showAllPast = false;
  render();
}

async function toggleFollow(id) {
  state.follows[id] = !state.follows[id];
  store.set("follows", state.follows);
  render();
  await fetch("/api/follow", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, truckId: id, on: state.follows[id], home: state.profile.homeLoc, work: state.profile.workLoc }),
  }).catch(() => {});
}

// ---------- following ----------
function renderFollowing(all) {
  const radius = state.profile.radius || 1.5;
  document.querySelectorAll(".radius-text").forEach((e) => (e.textContent = radius));
  document.querySelectorAll(".radius-input").forEach((e) => (e.value = radius));
  const followed = all.filter((t) => state.follows[t.id]);
  const nearOf = (t, s) => {
    const loc = s && s.lat != null ? { lat: s.lat, lon: s.lon } : null;
    const w = milesBetween(state.profile.workLoc, loc), h = milesBetween(state.profile.homeLoc, loc);
    if (w != null && w <= radius) return { where: "Work", d: w };
    if (h != null && h <= radius) return { where: "Home", d: h };
    return null;
  };
  $("#followed-list").innerHTML = followed.length ? followed.map((t) => {
    const weekStops = t.upcoming.filter((s) => s.t0 < Date.now() + 7 * 864e5);
    const near = weekStops.map((s) => ({ s, n: nearOf(t, s) })).filter((x) => x.n);
    return `<div class="card follow-card">
      ${thumb(t)}
      <div class="grow">
        <div class="row"><span class="strong" style="font-family:'Space Grotesk';font-size:19px">${esc(t.name)}</span>
        ${state.profile.workLoc || state.profile.homeLoc ? `<span class="near${near.length ? "" : " far"}">${near.length ? `${near.length} stop${near.length > 1 ? "s" : ""} within ${radius} mi this week` : "Not near you this week"}</span>` : ""}</div>
        <div class="muted" style="font-size:14px;margin-top:4px">${esc(t.status)}${t.here ? " · " + esc(t.here.place) : ""}</div>
        <div style="font-size:13px;margin-top:8px">This week: ${weekStops.length ? weekStops.map((s) => `${DAYS[new Date(s.t0).getDay()]} ${esc(s.place)}`).join(", ") : "no stops posted"}</div>
      </div>
      <div class="row">
        <button class="btn-outline" data-view-route="${esc(t.id)}">See route</button>
        <button class="btn-outline" data-unfollow="${esc(t.id)}" style="color:var(--accent-dark)">Unfollow</button>
      </div>
    </div>`;
  }).join("") : '<div class="card muted">You aren\'t following any trucks yet. Open one on the map and tap Follow.</div>';

  const nowNear = followed.flatMap((t) => [t.cur, ...t.upcoming.slice(0, 3)].filter(Boolean).map((s) => ({ t, s, n: nearOf(t, s) }))).filter((x) => x.n).sort((a, b) => a.s.t0 - b.s.t0).slice(0, 3);
  $("#nearby-now").innerHTML = nowNear.length ? nowNear.map(({ t, s, n }) => `
    <div class="notif"><div class="strong">${esc(t.name)} · ${n.d.toFixed(1)} mi from ${n.where}</div>
    <div class="muted-light">${s === t.cur ? "Parked now at" : fmtDate(new Date(s.t0)) + " " + fmtTime(new Date(s.t0)) + " at"} ${esc(s.place)}, ${timeRange(s)}</div></div>`).join("")
    : `<div class="notif">${state.profile.workLoc || state.profile.homeLoc ? "No followed trucks are coming within your radius soon. Widen it or follow more trucks." : "Add your Home or Work address in Profile to get nearby alerts."}</div>`;
}

// ---------- owners ----------
async function streamIngest(url, owner, logEl) {
  logEl.hidden = false;
  logEl.innerHTML = `<div class="strong">Adding ${esc(url)}</div>`;
  const res = await fetch("/api/trucks/ingest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, owner }) });
  if (!res.ok || !res.body) {
    const e = await res.json().catch(() => ({}));
    logEl.innerHTML += `<div class="err">${esc(e.error || "Something went wrong")}</div>`;
    return null;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", truck = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.log) logEl.innerHTML += `<div>· ${esc(msg.log)}</div>`;
      if (msg.error) logEl.innerHTML += `<div class="err">${esc(msg.error)}</div>`;
      if (msg.truck) {
        truck = msg.truck;
        logEl.innerHTML += `<div class="ok">${esc(truck.name)} is on the map: ${truck.stops.length} stops, ${(truck.menu || []).length} menu items. <a href="#map" data-open="${esc(truck.id)}">Open it</a></div>`;
      }
    }
  }
  await loadTrucks();
  return truck;
}

$("#intake-form").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector("button");
  btn.disabled = true; btn.textContent = "Reading your site…";
  const t = await streamIngest(f.url.value, f.owner.checked, $("#intake-log"));
  btn.disabled = false; btn.textContent = "Add my truck";
  if (t) { $("#dash-truck").value = t.id; renderDashboard(); }
};

$("#discover-btn").onclick = async (e) => {
  const btn = e.target;
  btn.disabled = true; btn.textContent = "Searching…";
  const list = $("#discover-list");
  list.innerHTML = '<div class="muted small">Tavily is searching for Seattle food truck websites…</div>';
  const sites = await fetch("/api/discover", { method: "POST" }).then((r) => r.json()).catch((err) => ({ error: err.message }));
  btn.disabled = false; btn.textContent = "Search again";
  if (sites.error) { list.innerHTML = `<div class="err">${esc(sites.error)}</div>`; return; }
  list.innerHTML = sites.length ? sites.map((s) => `
    <div class="cand"><div class="grow"><div class="title">${esc(s.title)}</div><div class="url">${esc(s.url)}</div><div class="muted small">${esc(s.snippet)}</div></div>
    <button class="btn-outline" data-add="${esc(s.url)}">Add</button></div>`).join("") : '<div class="muted small">No new sites found.</div>';
};

document.addEventListener("click", async (e) => {
  const add = e.target.closest("[data-add]");
  if (add) {
    add.disabled = true; add.textContent = "Adding…";
    const t = await streamIngest(add.dataset.add, false, $("#intake-log"));
    add.textContent = t ? "Added" : "Failed";
  }
  const open = e.target.closest("[data-open]");
  if (open) { e.preventDefault(); location.hash = "#map"; select(open.dataset.open); }
  const row = e.target.closest(".truck-row");
  if (row) select(row.dataset.id);
  if (e.target.closest("[data-when-any]")) { state.when = "any"; renderChips(); render(); }
  const vr = e.target.closest("[data-view-route]");
  if (vr) { location.hash = "#map"; state.route = true; state.when = "week"; renderChips(); select(vr.dataset.viewRoute); }
  const uf = e.target.closest("[data-unfollow]");
  if (uf) toggleFollow(uf.dataset.unfollow);
});

async function renderDashboard() {
  const sel = $("#dash-truck");
  const id = sel.value;
  const box = $("#dashboard");
  const t = state.trucks.find((x) => x.id === id);
  if (!t) { box.innerHTML = '<div class="card muted">Add a truck to see its dashboard.</div>'; return; }
  const d = decorate(t);
  const dash = await fetch(`/api/trucks/${encodeURIComponent(id)}/dashboard`).then((r) => r.json()).catch(() => ({ followers: 0, areas: [] }));
  const max = Math.max(1, ...dash.areas.map((a) => a.home + a.work));
  box.innerHTML = `
    <div class="card stack-sm">
      <h2>How customers find ${esc(t.name)}</h2>
      <div class="kpis">
        <div class="kpi"><div class="muted small">Followers</div><div class="v">${dash.followers}</div></div>
        <div class="kpi"><div class="muted small">Upcoming stops</div><div class="v">${d.upcoming.length}</div></div>
        <div class="kpi"><div class="muted small">Stops on record</div><div class="v">${d.stopsX.length}</div></div>
        <div class="kpi"><div class="muted small">Menu items</div><div class="v">${(t.menu || []).length}</div></div>
      </div>
    </div>
    <div class="card stack-sm">
      <h2>Where your followers are</h2>
      <div class="muted small">Rounded to the neighborhood from followers' Home and Work. Never exact addresses.</div>
      ${dash.areas.length ? dash.areas.map((a) => `<div><div class="row between small"><span class="strong">${esc(a.name)}</span><span class="muted">${a.home} home · ${a.work} work</span></div><div class="bar"><div style="width:${((a.home + a.work) / max) * 100}%"></div></div></div>`).join("") : '<div class="muted small">No followers with a saved place yet.</div>'}
    </div>
    <div class="card stack-sm">
      <h2>Your next stops</h2>
      ${d.upcoming.slice(0, 5).map((s) => `<div class="small"><span class="strong">${fmtDate(new Date(s.t0))}</span> · ${esc(s.place)} · ${timeRange(s)} <span class="muted">(${esc(s.source)})</span></div>`).join("") || '<div class="muted small">None posted.</div>'}
    </div>`;
}
$("#dash-truck").onchange = renderDashboard;

// ---------- profile ----------
const pf = $("#profile-form");
function fillProfile() {
  const p = state.profile;
  for (const k of ["name", "kind", "home", "work", "company"]) if (p[k] != null) pf[k].value = p[k];
}
pf.onsubmit = async (e) => {
  e.preventDefault();
  const msg = $("#profile-msg");
  msg.textContent = "Finding your places on the map…";
  const p = { ...state.profile };
  for (const k of ["name", "kind", "home", "work", "company"]) p[k] = pf[k].value.trim();
  const geo = async (q) => (q ? fetch("/api/geocode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q }) }).then((r) => r.json()) : {});
  const [h, w] = await Promise.all([geo(p.home), geo(p.work)]);
  p.homeLoc = h.lat ? h : null;
  p.workLoc = w.lat ? w : null;
  state.profile = p;
  store.set("profile", p);
  await fetch("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId, home: p.homeLoc, work: p.workLoc }) }).catch(() => {});
  const missing = [p.home && !p.homeLoc ? "Home" : "", p.work && !p.workLoc ? "Work" : ""].filter(Boolean);
  msg.textContent = missing.length ? `Saved, but we couldn't find ${missing.join(" and ")} on the map. Try a fuller address.` : "Saved.";
  drawPlaces(); render();
};
document.querySelectorAll(".radius-input").forEach((inp) => {
  inp.oninput = () => { state.profile.radius = Number(inp.value); store.set("profile", state.profile); drawPlaces(); render(); };
});

// ---------- filters ----------
const WHEN = [
  ["now", "Now", '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
  ["today", "Today", '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'],
  ["week", "This week", '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 14h2M12 14h2M16 14h0M8 17h2M12 17h2"/>'],
  ["day", "Pick a day", '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M12 13v4"/>'],
  ["any", "Any time", '<path d="M4 6h16M4 12h16M4 18h10"/>'],
];
function renderChips() {
  $("#when-chips").innerHTML = WHEN.map(([k, l, icon]) => `<button class="chip" data-when="${k}" aria-pressed="${state.when === k}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${l}</button>`).join("");
  $("#day-select").hidden = state.when !== "day";
  $("#day-select").value = state.day;
  $("#vegan-chip").setAttribute("aria-pressed", state.vegan);
  $("#gf-chip").setAttribute("aria-pressed", state.gf);
}
$("#when-chips").onclick = (e) => { const b = e.target.closest("[data-when]"); if (b) { state.when = b.dataset.when; renderChips(); render(); } };
$("#day-select").onchange = (e) => { state.day = e.target.value; render(); };
$("#cuisine-select").onchange = (e) => { state.cuisine = e.target.value; render(); };
$("#vegan-chip").onclick = () => { state.vegan = !state.vegan; renderChips(); render(); };
$("#gf-chip").onclick = () => { state.gf = !state.gf; renderChips(); render(); };
$("#q").oninput = (e) => { state.q = e.target.value; render(); };

// ---------- routing between views ----------
function route() {
  const tab = (location.hash.slice(1) || "map").split("/")[0];
  for (const v of ["map", "following", "profile", "owners"]) $(`#view-${v}`).hidden = v !== tab;
  document.querySelectorAll("[data-tab]").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  if (tab === "map") setTimeout(() => map.invalidateSize(), 0);
  if (tab === "owners") renderDashboard();
}
window.addEventListener("hashchange", route);

// ---------- data ----------
async function loadTrucks() {
  state.trucks = await fetch("/api/trucks").then((r) => r.json()).catch(() => []);
  const cuisines = [...new Set(state.trucks.flatMap((t) => t.cuisines || []))].sort();
  $("#cuisine-select").innerHTML = `<option value="All">All cuisines</option>` + cuisines.map((c) => `<option${c === state.cuisine ? " selected" : ""}>${esc(c)}</option>`).join("");
  const dsel = $("#dash-truck"), keep = dsel.value;
  dsel.innerHTML = state.trucks.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("");
  if (keep) dsel.value = keep;
  render();
}

async function loadStatus() {
  const s = await fetch("/api/status").then((r) => r.json()).catch(() => null);
  if (!s) return;
  $("#api-status").textContent = `Tavily ${s.tavily ? "on" : "off"} · Claude ${s.claude ? "on" : "off (add ANTHROPIC_API_KEY)"}`;
}

fillProfile();
renderChips();
drawPlaces();
route();
loadStatus();
await loadTrucks();
setInterval(render, 60_000); // keep "open now" honest
