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
  when: "any",
  day: DAYS[(new Date().getDay() + 1) % 7],
  cuisine: "All",
  vegan: false,
  gf: false,
  sel: null,
  route: true,
  showAllPast: false,
  follows: store.get("follows", {}),
  profile: store.get("profile", { radius: 1.5 }),
  alerts: [],        // today's alerts from /api/alerts
  alertsMeta: null,  // { following, places } from the last check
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
  // Between two stops on the same day: estimate it's driving from one to the other.
  const prev = past[past.length - 1];
  const moving = !cur && prev && next && sameDay(new Date(prev.t1), new Date(next.t0)) && next.t0 - prev.t1 <= 6 * 3600e3
    ? { from: prev, to: next } : null;
  let status, open = false;
  if (moving) status = `On the move, next stop ${fmtTime(new Date(next.t0))}`;
  else if (cur) { open = true; status = `Open now, until ${fmtTime(new Date(cur.t1))}`; }
  else if (next && sameDay(new Date(next.t0), today)) status = `Opens ${fmtTime(new Date(next.t0))} today`;
  else if (next) status = `Next stop ${fmtDate(new Date(next.t0))} ${fmtTime(new Date(next.t0))}`;
  else status = "No upcoming stops posted";
  const p = state.profile;
  const loc = here && here.lat != null ? { lat: here.lat, lon: here.lon } : null;
  return {
    ...t, stopsX: stops, cur, next, here, past, upcoming, open, status, loc, moving,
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
// Food-type thumbnails: an emoji for the truck's main food, on a soft tint.
const FOOD = [
  [/taco|mexic|taquer|oaxac|jalisco|camion|chapulin|costen|xochi|vandalz/i, "🌮", "#FDE7D3"],
  [/burrito/i, "🌯", "#FDE7D3"],
  [/pizza/i, "🍕", "#FDE2DD"],
  [/bbq|barbecue|smoke|brisket|slaw/i, "🍖", "#F6E3D7"],
  [/burger|american|swagg/i, "🍔", "#FBE9D0"],
  [/fried chicken|chicken|peck/i, "🍗", "#FBE9D0"],
  [/hot ?dog|dogs\b|sausage|mustard/i, "🌭", "#FBE9D0"],
  [/sandwich|deli\b|sub\b|hoagie|roll/i, "🥪", "#F3EBD9"],
  [/gyro|kebab|falafel|shawarma|mediterr|greek|theo|hallava|salam/i, "🥙", "#E9F1DD"],
  [/pho|vietnam|ramen|noodle|taiwan/i, "🍜", "#E8EEF8"],
  [/thai|curry|indian|naan|bumbu|indonesia/i, "🍛", "#FDEFD3"],
  [/sushi|japan|poke/i, "🍣", "#E6F1F6"],
  [/korea|koreano|bulgogi/i, "🍲", "#FCE4E4"],
  [/hawaii|fiji|tolu|island/i, "🍍", "#FFF3C4"],
  [/momo|dumpling|nepal|kathmandu/i, "🥟", "#F3EBD9"],
  [/ceviche|seafood|fish|hooks|shrimp|cajun|creole|nola|orleans/i, "🦐", "#E3F0F4"],
  [/southern|soul/i, "🍗", "#FBE9D0"],
  [/crepe|waffle|pancake/i, "🥞", "#FBEBD6"],
  [/breakfast|egg|morning|sunny/i, "🍳", "#FFF4CF"],
  [/arepa|venezuel|latin|colomb|papare/i, "🫓", "#F3EBD9"],
  [/frybread|native/i, "🫓", "#F3EBD9"],
  [/filipino|chebog|lumpia/i, "🍢", "#FCE4E4"],
  [/italian|pasta/i, "🍝", "#FDE2DD"],
  [/dessert|ice cream|donut|sweet/i, "🍦", "#FCE7F3"],
  [/coffee|espresso/i, "☕", "#EFE6DC"],
  [/vegan|vegetarian|salad|plant/i, "🥗", "#E4F4E4"],
];
function foodOf(t) {
  // The name is the strongest hint (Hawk Dogs, Five Hooks), then cuisine tags, then the blurb.
  for (const hay of [t.name, ...(t.cuisines || []), (t.description || "").slice(0, 160)]) {
    const f = FOOD.find((x) => x[0].test(hay || ""));
    if (f) return f;
  }
  return [null, "🚚", "#ECEEF2"];
}
function thumb(t, size = "") {
  const [, emoji, bg] = foodOf(t);
  return `<span class="thumb ${size}" style="background:${bg}" aria-hidden="true">${emoji}</span>`;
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

let movingMarker = null;
const moveFrac = (m, now = Date.now()) => Math.max(0, Math.min(1, (now - m.from.t1) / (m.to.t0 - m.from.t1)));
// Point a fraction f of the way along a path, measured by distance.
function along(path, f) {
  const d = [0];
  for (let i = 1; i < path.length; i++) d.push(d[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], (path[i][1] - path[i - 1][1]) * 0.67));
  const goal = f * d[d.length - 1];
  let i = d.findIndex((x) => x >= goal);
  if (i <= 0) return path[Math.max(0, i)];
  const k = (goal - d[i - 1]) / (d[i] - d[i - 1] || 1);
  return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * k, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * k];
}
const lerpStop = (m, path) => along(path || [[m.from.lat, m.from.lon], [m.to.lat, m.to.lon]], moveFrac(m));

// Road-following route through points (server asks OSRM and caches). Straight segments where routing fails.
const roadCache = new Map();
function roadPath(points) {
  const key = JSON.stringify(points);
  if (!roadCache.has(key)) {
    roadCache.set(key, fetch("/api/route", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ points }) })
      .then((r) => r.json())
      .then(({ legs }) => points.slice(1).flatMap((b, i) => (legs[i]?.path?.length ? legs[i].path : [points[i], b])))
      .catch(() => { roadCache.delete(key); return points; }));
  }
  return roadCache.get(key);
}
// Nudge the truck along every few seconds without redrawing everything.
function tickMovers() {
  document.querySelectorAll(".stop.moving").forEach((el) => {
    const f = moveFrac({ from: { t1: +el.dataset.from }, to: { t0: +el.dataset.to } });
    el.style.setProperty("--f", f.toFixed(4));
  });
  if (movingMarker && map.hasLayer(movingMarker)) movingMarker.setLatLng(lerpStop(movingMarker.moving, movingMarker.path));
}
setInterval(tickMovers, 5000);

function drawMap(list) {
  movingMarker = null;
  pinLayer.clearLayers();
  routeLayer.clearLayers();
  const sel = state.sel && list.find((t) => t.id === state.sel);
  const showRoute = sel && state.route;

  if (showRoute) {
    const past = sel.past.filter((s) => s.lat != null).slice(-6);
    const next = sel.upcoming.filter((s) => s.lat != null).slice(0, 6);
    const pastPts = past.map((s) => [s.lat, s.lon]);
    const nextPts = (sel.cur && sel.cur.lat != null ? [[sel.cur.lat, sel.cur.lon]] : pastPts.slice(-1)).concat(next.map((s) => [s.lat, s.lon]));
    const curPt = sel.cur && sel.cur.lat != null ? [[sel.cur.lat, sel.cur.lon]] : [];
    const pastLine = L.polyline(pastPts.concat(curPt), { color: "#94A3B8", weight: 4, dashArray: "2 9", lineCap: "round", opacity: 0.5 }).addTo(routeLayer);
    const nextLine = L.polyline(nextPts, { color: "#C2410C", weight: 5, opacity: 0.35, dashArray: "6 8" }).addTo(routeLayer);
    // Swap the straight placeholders for road routes when they arrive.
    roadPath(pastPts.concat(curPt)).then((p) => { if (routeLayer.hasLayer(pastLine)) pastLine.setLatLngs(p).setStyle({ opacity: 0.9 }); });
    roadPath(nextPts).then((p) => { if (routeLayer.hasLayer(nextLine)) nextLine.setLatLngs(p).setStyle({ opacity: 0.9, dashArray: null }); });
    past.forEach((s) => L.marker([s.lat, s.lon], { icon: L.divIcon({ html: '<div class="stop-dot past"></div>' }) }).bindTooltip(`${fmtDate(new Date(s.t0))} · ${esc(s.place)}`).addTo(routeLayer));
    next.forEach((s, i) => L.marker([s.lat, s.lon], { icon: L.divIcon({ html: `<div class="stop-dot">${i + 1}</div>` }) }).bindTooltip(`${fmtDate(new Date(s.t0))} · ${esc(s.place)} · ${timeRange(s)}`).addTo(routeLayer));
    if (sel.moving && sel.moving.from.lat != null && sel.moving.to.lat != null) {
      movingMarker = L.marker(lerpStop(sel.moving), { zIndexOffset: 2000, interactive: false, icon: L.divIcon({ className: "", iconSize: [34, 34], iconAnchor: [17, 17], html: '<div class="map-mover">🚚</div>' }) }).addTo(routeLayer);
      movingMarker.moving = sel.moving;
      const mm = movingMarker;
      roadPath([[sel.moving.from.lat, sel.moving.from.lon], [sel.moving.to.lat, sel.moving.to.lon]]).then((p) => { mm.path = p; if (map.hasLayer(mm)) mm.setLatLng(lerpStop(mm.moving, p)); });
    }
    const all = pastPts.concat(nextPts);
    if (all.length) map.fitBounds(L.latLngBounds(all).pad(0.2), { paddingTopLeft: [20, 70] });
  }

  const pins = showRoute ? [sel] : list;
  for (const t of pins) {
    if (!t.loc) continue;
    const [, emoji, bg] = foodOf(t);
    const sel = t.id === state.sel;
    const icon = L.divIcon({ className: "", iconSize: [36, 44], iconAnchor: [18, 44], html: `<div class="food-pin${sel ? " sel" : ""}${t.open ? " open" : ""}"><span style="background:${bg}">${emoji}</span></div>${sel ? `<div class="pin-label">${esc(t.name)}</div>` : ""}` });
    L.marker([t.loc.lat, t.loc.lon], { icon, zIndexOffset: sel ? 1000 : t.open ? 500 : 0 }).bindTooltip(`${esc(t.name)} · ${esc(t.status)}`, { direction: "top", offset: [0, -40] }).on("click", () => select(t.id)).addTo(pinLayer);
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
  const list = all.filter(fits).sort((a, b) => (a.distWork ?? 99) - (b.distWork ?? 99) || Number(b.open) - Number(a.open) || Number(Boolean(b.next)) - Number(Boolean(a.next)) || a.name.localeCompare(b.name));
  $("#result-label").textContent = `${list.length} ${list.length === 1 ? "truck" : "trucks"}`;
  $("#sort-label").textContent = state.profile.workLoc ? "sorted by distance from Work" : "add Work in Profile to sort by distance";
  $("#truck-list").innerHTML = list.length
    ? list.map((t) => `
      <button class="truck-row${t.id === state.sel ? " selected" : ""}" data-id="${esc(t.id)}">
        ${thumb(t)}
        <span class="row-body">
          <span class="row-top"><span class="row-name">${esc(t.name)}</span>${t.distWork != null ? `<span class="row-dist">${t.distWork.toFixed(1)} mi</span>` : ""}</span>
          <span class="row-sub">${esc((t.cuisines || []).join(", ") || "Food truck")}${t.here ? " · " + esc(t.here.place) : ""}</span>
          <span class="tags"><span class="status${t.open ? " open" : ""}${t.moving ? " moving" : ""}">${t.moving ? "🚚 " : ""}${esc(t.status)}</span>${t.vegan ? '<span class="tag">Vegan options</span>' : ""}${t.glutenFree ? '<span class="tag">Gluten free</span>' : ""}</span>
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

const SVG = (d, cls = "") => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  directions: '<path d="M12 2l10 10-10 10L2 12zM9 14v-3h5M12 8.5l2.5 2.5-2.5 2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  Website: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  "Order online": '<path d="M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0"/>',
  Instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".8"/>',
  Facebook: '<path d="M14 21v-8h3l.5-3.5H14V7.5c0-1 .4-1.7 1.8-1.7H18V2.7A20 20 0 0 0 15.3 2.5C12.6 2.5 11 4 11 7v2.5H8V13h3v8"/>',
  Yelp: '<path d="M12 3l2.4 5.6 6 .5-4.6 4 1.4 5.9L12 15.9 6.8 19l1.4-5.9-4.6-4 6-.5z"/>',
  "Google Maps": '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  Foursquare: '<path d="M7 3h10l-1.5 8H11l-3 5V3zM11 7h5"/>',
  Nextdoor: '<path d="M3 11l9-7 9 7M6 9.5V20h12V9.5"/>',
  X: '<path d="M4 4l16 16M20 4L4 20"/>',
  TikTok: '<path d="M14 3v11a4 4 0 1 1-4-4M14 3c.5 2.5 2.5 4.5 5 4.5"/>',
};

function hoursList(t) {
  // Every posted time from now on, grouped by day.
  const rows = [...(t.cur ? [t.cur] : []), ...t.upcoming].slice(0, 21);
  if (!rows.length) return '<div class="muted small">No upcoming times posted yet.</div>';
  return rows.map((s) => {
    const d = new Date(s.t0);
    return `<div class="hours-row${s === t.cur ? " now" : ""}"><span class="hours-day">${sameDay(d, new Date()) ? "Today" : `${DAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`}</span><span class="hours-place">${esc(s.place)}</span><span class="hours-time">${timeRange(s)}</span></div>`;
  }).join("");
}

function renderDetail(t) {
  const el = $("#detail");
  if (!t) { el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  const following = Boolean(state.follows[t.id]);
  const target = t.cur || t.next || t.here;
  const dirUrl = target ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target.address || target.place)}` : "";
  const pastShown = state.showAllPast ? t.past : t.past.slice(-4);
  const timeline = [
    ...pastShown.map((s) => ({ s, kind: "past", tag: "Visited" })),
    ...(t.cur ? [{ s: t.cur, kind: "cur", tag: "Here now" }] : []),
    ...(t.moving ? [{ s: t.moving.to, kind: "moving", tag: "On the move" }] : []),
    ...t.upcoming.slice(0, 8).map((s) => ({ s, kind: "next", tag: "Planned" })),
  ];
  const links = [
    ["Website", t.website], ["Order online", t.orderUrl], ["Instagram", t.socials?.instagram], ["Facebook", t.socials?.facebook],
    ["Yelp", t.socials?.yelp], ["Google Maps", `https://www.google.com/maps/search/${encodeURIComponent(t.name + " food truck Seattle")}`],
    ["Foursquare", t.socials?.foursquare], ["Nextdoor", t.socials?.nextdoor], ["X", t.socials?.twitter], ["TikTok", t.socials?.tiktok],
  ].filter(([, u]) => safeUrl(u));
  const photos = (t.photos || []).filter((p) => safeUrl(p.url));
  const menu = [...(t.menu || [])].sort((a, b) => Number(Boolean(b.popular)) - Number(Boolean(a.popular)) || Number(Boolean(b.image)) - Number(Boolean(a.image)));
  const dist = [t.distWork != null ? `${t.distWork.toFixed(1)} mi from Work` : "", t.distHome != null ? `${t.distHome.toFixed(1)} mi from Home` : ""].filter(Boolean).join(" · ");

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
    <div class="info-rows">
      <div class="info-row">
        ${dirUrl ? `<a class="info-ico dir" href="${esc(dirUrl)}" target="_blank" rel="noopener" aria-label="Directions" title="Directions">${SVG(ICON.directions)}</a>` : `<span class="info-ico">${SVG(ICON.pin)}</span>`}
        <div class="info-text">${target ? `<div class="strong">${esc(target.place)}</div>${target.address && target.address !== target.place ? `<div class="muted small">${esc(target.address)}</div>` : ""}` : '<div class="muted">No location posted yet</div>'}${dist ? `<div class="muted small">${dist}</div>` : ""}</div>
      </div>
      <details class="info-row hours">
        <summary><span class="info-ico">${SVG(ICON.clock)}</span><span class="info-text"><span class="status-line${t.open ? " open" : ""}">${esc(t.status)}</span></span>${SVG(ICON.chevron, "chev")}</summary>
        <div class="hours-list">${hoursList(t)}</div>
      </details>
    </div>
    <div class="actions">
      ${dirUrl ? `<a class="action primary" href="${esc(dirUrl)}" target="_blank" rel="noopener"><span class="circle"><svg viewBox="0 0 24 24"><path d="M12 2l10 10-10 10L2 12zM9 14v-3h5M12 8.5l2.5 2.5-2.5 2.5"/></svg></span>Directions</a>` : ""}
      <button class="action${following ? " on" : ""}" id="follow-btn" aria-pressed="${following}"><span class="circle"><svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg></span>${following ? "Following" : "Follow"}</button>
      ${safeUrl(t.website) ? `<a class="action" href="${esc(t.website)}" target="_blank" rel="noopener"><span class="circle"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg></span>Website</a>` : ""}
      ${t.phone ? `<a class="action" href="tel:${esc(t.phone.replace(/[^\d+]/g, ""))}"><span class="circle"><svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg></span>Call</a>` : ""}
    </div>
    ${t.description ? `<p class="muted" style="margin:0">${esc(t.description)}</p>` : ""}
    ${photos.length ? `
    <div>
      <h2 style="margin-bottom:8px">Photos</h2>
      <div class="photo-strip">${photos.map((p, i) => `<a href="${esc(p.url)}" target="_blank" rel="noopener" class="photo${i === 0 ? " big" : ""}" title="${esc(p.caption || p.from)}"><img src="${esc(p.url)}" alt="${esc(p.caption || t.name + " photo")}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.remove()"></a>`).join("")}</div>
      <div class="muted small" style="margin-top:4px">From ${esc([...new Set(photos.map((p) => p.from.toLowerCase()))].join(" and "))}</div>
    </div>` : ""}
    <div>
      <div class="section-head">
        <h2>Upcoming stops and route</h2>
        <button class="toggle" id="route-btn" aria-pressed="${state.route}">${state.route ? "Hide on map" : "Show on map"}</button>
      </div>
      <div class="timeline">${timeline.length ? timeline.map(({ s, kind, tag }) => kind === "moving" ? `
        <div class="stop moving" data-from="${t.moving.from.t1}" data-to="${t.moving.to.t0}">
          <div class="rail"><div class="rail-done"></div><div class="mover" title="Estimated from the schedule, not live GPS">🚚</div></div>
          <div class="stop-body">
            <div style="min-width:0"><div class="stop-title">Driving to ${esc(s.place)}</div><div class="stop-sub">Left ${esc(t.moving.from.place)} at ${fmtTime(new Date(t.moving.from.t1))} · arrives about ${fmtTime(new Date(s.t0))}</div><div class="stop-sub small">Estimated from the posted schedule</div></div>
            <span class="stop-tag">${tag}</span>
          </div>
        </div>` : `
        <div class="stop ${kind}">
          <div class="rail"><div class="node"></div></div>
          <div class="stop-body">
            <div style="min-width:0"><div class="stop-title">${fmtDate(new Date(s.t0))} · ${esc(s.place)}</div><div class="stop-sub">${timeRange(s)}${s.address ? " · " + esc(s.address) : ""}</div></div>
            <span class="stop-tag">${tag}</span>
          </div>
        </div>`).join("") : '<div class="muted small">No stops found on this truck\'s site yet.</div>'}</div>
      ${t.past.length > 4 ? `<button class="more-btn" id="past-btn">${state.showAllPast ? "Show fewer past stops" : `Show full history (${t.past.length} past stops)`}</button>` : ""}
    </div>
    ${menu.length ? `
    <div>
      <h2 style="margin-bottom:6px">Menu highlights</h2>
      ${menu.slice(0, 8).map((m) => `<div class="menu-item">
        ${safeUrl(m.image) ? `<img class="menu-img" src="${esc(m.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
        <span class="menu-name">${esc(m.item)} ${m.popular ? '<span class="tag popular">Popular</span>' : ""}${m.vegan ? '<span class="tag">V</span>' : ""}${m.glutenFree ? '<span class="tag">GF</span>' : ""}</span>
        <span class="muted">${esc(m.price)}</span></div>`).join("")}
      ${menu.length > 8 ? `<div class="muted small" style="margin-top:6px">+${menu.length - 8} more items</div>` : ""}
    </div>` : ""}
    ${links.length ? `<div><h2 style="margin-bottom:8px">Find them online</h2><div class="links">${links.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${SVG(ICON[n] || ICON.Website)}${n}</a>`).join("")}</div></div>` : ""}
    <details class="sources">
      <summary><h6>Where this info came from</h6>${SVG(ICON.chevron, "chev")}</summary>
      ${(t.sources || []).map((s) => `<div class="src"><span><a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${esc(s.src)}</a> · ${esc(s.field)}</span><span class="muted" style="white-space:nowrap">${ago(s.when)}</span></div>`).join("")}
      <button class="more-btn" id="refresh-btn">Refresh schedule now</button>
    </details>`;

  tickMovers();
  for (const [sel, key] of [[".hours", "hoursOpen"], [".sources", "sourcesOpen"]]) {
    const d = el.querySelector(sel);
    if (d) { d.open = Boolean(state[key]); d.addEventListener("toggle", () => (state[key] = d.open)); }
  }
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
  if (state.follows[id] && !alertPlaces().length) {
    const t = state.trucks.find((x) => x.id === id);
    toast({ title: `Following ${t?.name || "this truck"}`, body: "Add Home or Work in Profile so we can tell you when it parks nearby.", onClick: () => { location.hash = "profile"; } });
  }
  await checkAlerts();
}

// ---------- alerts ----------
// The server matches today's stops of trucks you follow against your places.
// Places go with each request and aren't stored. Each stop alerts once (ftf:notified).
function alertPlaces() {
  const p = state.profile;
  return [["You", state.here], ["Home", p.homeLoc], ["Work", p.workLoc]]
    .filter(([, l]) => l && Number.isFinite(l.lat))
    .map(([label, l]) => ({ label, lat: l.lat, lon: l.lon }));
}

let alertsBusy = null;
async function checkAlerts() {
  if (alertsBusy) return alertsBusy;
  alertsBusy = (async () => {
    const res = await fetch("/api/alerts", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, places: alertPlaces(), radius: state.profile.radius || 1.5 }),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!res) { state.alerts = []; state.alertsMeta = { offline: true }; renderAlerts(); return; }
    state.alerts = res.alerts || [];
    state.alertsMeta = { following: res.following, places: res.places };
    const notified = new Set(store.get("notified", []));
    const fresh = state.alerts.filter((a) => !notified.has(a.id));
    for (const a of fresh) { announce(a); notified.add(a.id); }
    store.set("notified", [...notified].slice(-300));
    renderAlerts(fresh.length > 0);
    render();
  })();
  try { await alertsBusy; } finally { alertsBusy = null; }
}

const alertWhen = (a) => (a.live ? `Parked now, until ${fmtTime(new Date(a.end))}` : timeRange(a));
const alertNear = (a) => `${a.near.miles.toFixed(1)} mi from ${a.near.label === "You" ? "you" : a.near.label}`;
const alertTitle = (a) => `${a.truckName} is ${a.live ? "parked" : "parking"} near ${a.near.label === "You" ? "you" : a.near.label} today`;

function openTruck(id) {
  location.hash = "map";
  select(id);
}

function announce(a) {
  const body = `${alertNear(a)} · ${alertWhen(a)} · ${a.place}`;
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      const n = new Notification(alertTitle(a), { body, tag: a.id });
      n.onclick = () => { window.focus(); openTruck(a.truckId); n.close(); };
    } catch { /* some browsers only allow notifications from a service worker */ }
  }
  const t = state.trucks.find((x) => x.id === a.truckId);
  toast({ title: alertTitle(a), body, truck: t, onClick: () => openTruck(a.truckId) });
}

function toast({ title, body, truck, onClick, ms = 9000 }) {
  const el = document.createElement("div");
  el.className = `toast${truck ? "" : " plain"}`;
  el.setAttribute("role", "status");
  el.innerHTML = `${truck ? thumb(decorate(truck), "sm") : ""}<div><div class="strong">${esc(title)}</div><div class="muted-light">${esc(body)}</div></div><button class="x" aria-label="Dismiss">×</button>`;
  const close = () => el.remove();
  el.onclick = (e) => { close(); if (!e.target.closest(".x")) onClick?.(); };
  $("#toasts").append(el);
  setTimeout(close, ms);
}

function renderAlerts(ring = false) {
  const read = new Set(store.get("alertsRead", []));
  const unread = state.alerts.filter((a) => !read.has(a.id)).length;
  const bell = $("#bell");
  bell.classList.toggle("has-alerts", state.alerts.length > 0);
  bell.setAttribute("aria-label", unread ? `Alerts, ${unread} new` : "Alerts");
  $("#bell-count").hidden = !unread;
  $("#bell-count").textContent = unread;
  if (ring) { bell.classList.remove("ring"); void bell.offsetWidth; bell.classList.add("ring"); }
  const m = state.alertsMeta;
  let empty = "";
  if (m?.offline) empty = "Alerts need the live server. This snapshot can't check them; run the app locally (cd web && npm start).";
  else if (m && !m.following) empty = "You aren't following any trucks yet. Open one on the map and tap Follow.";
  else if (m && !m.places) empty = 'Add Home or Work in <a href="#profile">Profile</a>, or tap "Use my location" on the Following page, so we know what counts as near.';
  else if (m) empty = "None of the trucks you follow park near you today. We'll check again in a few minutes.";
  $("#alerts-list").innerHTML = state.alerts.length ? state.alerts.map((a) => {
    const t = state.trucks.find((x) => x.id === a.truckId);
    return `<button class="alert-row${read.has(a.id) ? "" : " unread"}" data-alert-truck="${esc(a.truckId)}">
      ${t ? thumb(decorate(t), "sm") : "<span></span>"}
      <span><span class="strong">${esc(a.truckName)}</span><br><span class="alert-near">${esc(alertNear(a))}</span><br>${esc(alertWhen(a))} · ${esc(a.place)}</span>
      <span class="alert-tag${a.live ? " live" : ""}">${a.live ? "Live" : "Today"}</span>
    </button>`;
  }).join("") : `<div class="alerts-empty">${empty || "Checking…"}</div>`;
  renderNotifState();
}

function renderNotifState() {
  const has = "Notification" in window;
  const perm = has ? Notification.permission : "unsupported";
  const text = { granted: "Browser alerts are on", denied: "Browser alerts are blocked in your browser settings", default: "Browser alerts are off", unsupported: "This browser can't show alerts" }[perm];
  document.querySelectorAll(".notif-state").forEach((e) => (e.textContent = text));
  document.querySelectorAll(".notif-enable").forEach((b) => (b.hidden = perm !== "default"));
}

document.querySelectorAll(".notif-enable").forEach((b) => {
  b.onclick = async () => {
    if (!("Notification" in window)) return;
    const perm = await Notification.requestPermission();
    renderNotifState();
    if (perm === "granted") new Notification("Alerts are on", { body: "We'll tell you when a truck you follow parks near you today." });
  };
});

function setPopover(open) {
  $("#alerts-pop").hidden = !open;
  $("#bell").setAttribute("aria-expanded", open);
  if (open) {
    store.set("alertsRead", [...new Set([...store.get("alertsRead", []), ...state.alerts.map((a) => a.id)])].slice(-300));
    setTimeout(() => renderAlerts(), 1500); // let the unread highlight show briefly, then clear the badge
  }
}
$("#bell").onclick = () => setPopover($("#alerts-pop").hidden);
$("#alerts-list").onclick = (e) => {
  const row = e.target.closest("[data-alert-truck]");
  if (row) { setPopover(false); openTruck(row.dataset.alertTruck); }
  if (e.target.closest('a[href="#profile"]')) setPopover(false);
};
document.addEventListener("click", (e) => { if (!$("#alerts-pop").hidden && !e.target.closest(".bell-wrap")) setPopover(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#alerts-pop").hidden) { setPopover(false); $("#bell").focus(); } });

// ---------- following ----------
function renderFollowing(all) {
  const radius = state.profile.radius || 1.5;
  document.querySelectorAll(".radius-text").forEach((e) => (e.textContent = radius));
  document.querySelectorAll(".radius-input").forEach((e) => (e.value = radius));
  const followed = all.filter((t) => state.follows[t.id]);
  const nearOf = (t, s) => {
    const loc = s && s.lat != null ? { lat: s.lat, lon: s.lon } : null;
    const me = milesBetween(state.here, loc), w = milesBetween(state.profile.workLoc, loc), h = milesBetween(state.profile.homeLoc, loc);
    const opts = [["you", me], ["Work", w], ["Home", h]].filter(([, d]) => d != null && d <= radius).sort((a, b) => a[1] - b[1]);
    return opts.length ? { where: opts[0][0], d: opts[0][1] } : null;
  };
  const hasPlace = state.here || state.profile.workLoc || state.profile.homeLoc;
  $("#followed-list").innerHTML = followed.length ? followed.map((t) => {
    const weekStops = t.upcoming.filter((s) => s.t0 < Date.now() + 7 * 864e5);
    const near = weekStops.map((s) => ({ s, n: nearOf(t, s) })).filter((x) => x.n);
    const spot = t.cur || t.next || t.here;
    return `<div class="card follow-card">
      ${thumb(t)}
      <div class="grow">
        <div class="row"><span class="strong" style="font-family:'Space Grotesk';font-size:19px">${esc(t.name)}</span>
        ${hasPlace ? `<span class="near${near.length ? "" : " far"}">${near.length ? `${near.length} stop${near.length > 1 ? "s" : ""} within ${radius} mi this week` : "Outside your radius"}</span>` : ""}</div>
        <div class="muted" style="font-size:14px;margin-top:4px">${esc((t.cuisines || [])[0] || "Food truck")} · ${esc(t.status)}</div>
        ${spot ? `<div class="muted" style="font-size:14px">${esc(spot.address && spot.address !== spot.place ? `${spot.place}, ${spot.address}` : spot.place)}</div>` : ""}
        ${state.alerts.filter((a) => a.truckId === t.id).map((a) => `<div class="today-line">Today: ${esc(alertNear(a))}, ${a.live ? "parked now" : fmtTime(new Date(a.start))} at ${esc(a.place)}</div>`).join("")}
        <div style="font-size:13px;margin-top:8px">This week: ${weekStops.length ? weekStops.map((s) => `${DAYS[new Date(s.t0).getDay()]} ${esc(s.place)}`).join(", ") : "no stops posted"}</div>
      </div>
      <div class="row">
        <button class="btn-outline" data-view-route="${esc(t.id)}">View on map</button>
        <button class="btn-ghost" data-unfollow="${esc(t.id)}">Unfollow</button>
      </div>
    </div>`;
  }).join("") : '<div class="card muted">You aren\'t following any trucks yet. Open one on the map and tap Follow.</div>';

  // "Trucks near you": the alert and the Live Activity, one row per truck.
  const nowNear = followed.flatMap((t) => [t.cur, ...t.upcoming.slice(0, 3)].filter(Boolean).map((s) => ({ t, s, n: nearOf(t, s) })))
    .filter((x) => x.n).sort((a, b) => a.s.t0 - b.s.t0)
    .filter((x, i, arr) => arr.findIndex((y) => y.t.id === x.t.id) === i).slice(0, 4);
  $("#nearby-now").innerHTML = nowNear.length ? nowNear.map(({ t, s, n }) => {
    const live = s === t.cur;
    const total = (s.t1 || s.t0) - s.t0, left = Math.max(0, (s.t1 || 0) - Date.now());
    const pct = live && total > 0 ? Math.round(100 * (1 - left / total)) : 0;
    return `<div class="near-row${live ? " live" : ""}">
      ${thumb(t, "sm")}
      <div class="near-body">
        <div class="strong">${esc(t.name)}</div>
        <div class="near-dist">${n.d.toFixed(1)} mi from ${n.where === "you" ? "you" : n.where}</div>
        <div class="muted-light small">${live ? "Parked now at" : `${fmtDate(new Date(s.t0))} ${fmtTime(new Date(s.t0))} at`} ${esc(s.place)}</div>
        ${live ? `<div class="live-bar"><i style="width:${pct}%"></i></div><div class="muted-light small">Serving until ${fmtTime(new Date(s.t1))} · ${Math.round(left / 60000)} min left</div>` : `<div class="muted-light small">${timeRange(s)}</div>`}
      </div>
      <span class="near-tag">${live ? "Live" : "Soon"}</span>
    </div>`;
  }).join("")
    : `<div class="near-row empty">${hasPlace ? "No followed trucks are coming within your radius soon. Widen it or follow more trucks." : "Use your location or add Home or Work in Profile to get nearby alerts."}</div>`;
  drawRadiusMap();
}

// Small map on the Following page: you in the middle, your alert radius around you.
let radiusMap, radiusLayer;
function drawRadiusMap() {
  const box = $("#radius-map");
  if (!box || $("#view-following").hidden) return;
  if (!radiusMap) {
    radiusMap = L.map(box, { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(radiusMap);
    radiusLayer = L.layerGroup().addTo(radiusMap);
  }
  radiusMap.invalidateSize();
  radiusLayer.clearLayers();
  const p = state.profile;
  const [center, label] = state.here ? [state.here, "You"] : p.workLoc ? [p.workLoc, "Work"] : p.homeLoc ? [p.homeLoc, "Home"] : [{ lat: SEATTLE[0], lon: SEATTLE[1] }, "Seattle"];
  radiusMap.setView([center.lat, center.lon], 13);
  const circle = L.circle([center.lat, center.lon], { radius: (p.radius || 1.5) * 1609.34, color: "#C2410C", weight: 2, dashArray: "4 6", fillOpacity: 0.08 }).addTo(radiusLayer);
  L.marker([center.lat, center.lon], { icon: L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9], html: '<div class="me-dot"></div>' }), interactive: false }).addTo(radiusLayer);
  radiusMap.fitBounds(circle.getBounds().pad(0.15));
  $("#radius-center").textContent = label === "Seattle" ? "Centered on Seattle until we know where you are" : `Centered on ${label === "You" ? "your current location" : `your ${label} address`}`;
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
  checkAlerts();
};
let radiusTimer;
document.querySelectorAll(".radius-input").forEach((inp) => {
  inp.oninput = () => {
    state.profile.radius = Number(inp.value); store.set("profile", state.profile); drawPlaces(); render();
    clearTimeout(radiusTimer); radiusTimer = setTimeout(checkAlerts, 600);
  };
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
  if (tab === "following") setTimeout(drawRadiusMap, 0);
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
  $("#api-status").textContent = s.static ? "Snapshot · schedules as of the last build" : `Tavily ${s.tavily ? "on" : "off"} · Claude ${s.claude ? "on" : "off (add ANTHROPIC_API_KEY)"}`;
}

$("#use-location").onclick = () => {
  const btn = $("#use-location");
  if (!navigator.geolocation) { btn.textContent = "Location isn't available in this browser"; return; }
  btn.textContent = "Finding you…";
  navigator.geolocation.getCurrentPosition(
    (pos) => { state.here = { lat: pos.coords.latitude, lon: pos.coords.longitude }; btn.textContent = "Using your current location"; render(); checkAlerts(); },
    () => { btn.textContent = "Couldn't get your location"; },
    { timeout: 10000 });
};
fillProfile();
renderChips();
drawPlaces();
route();
loadStatus();
renderAlerts();
await loadTrucks();
await checkAlerts();
setInterval(render, 60_000); // keep "open now" honest
setInterval(checkAlerts, 5 * 60_000); // pick up stops that come into range during the day
