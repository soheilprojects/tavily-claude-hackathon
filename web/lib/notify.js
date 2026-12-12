// Alerts: which followed trucks park near one of your places today.
// No dependencies, so the server can call it per request and tests can call it directly.

export const TZ = "America/Los_Angeles";
const DEFAULT_STOP_MS = 3 * 3600e3; // stops without an end time: assume 3 hours, like the front end

export function milesBetween(a, b) {
  if (!a || !b) return null;
  const R = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Calendar day (YYYY-MM-DD) of an instant in a timezone. */
export function localDay(t, tz = TZ) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

/**
 * Today's stops of followed trucks within `radius` miles of any place.
 * - trucks: [{ id, name, stops: [{ start, end, place, address, lat, lon }] | { key: stop } }]
 * - followIds: truck ids the consumer follows
 * - places: [{ label, lat, lon }]
 * Returns one alert per stop, nearest place attached; live stops first, then by start.
 */
export function todayAlerts({ trucks, followIds, places, radius, now = new Date(), tz = TZ }) {
  const follow = new Set(followIds);
  const pts = (places || []).filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon));
  if (!follow.size || !pts.length || !(radius > 0)) return [];
  const nowMs = new Date(now).getTime();
  const today = localDay(nowMs, tz);
  const alerts = [];
  for (const t of trucks) {
    if (!follow.has(t.id)) continue;
    const stops = Array.isArray(t.stops) ? t.stops : Object.values(t.stops || {});
    for (const s of stops) {
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
      const t0 = Date.parse(s.start);
      if (!Number.isFinite(t0) || localDay(t0, tz) !== today) continue;
      const t1 = s.end ? Date.parse(s.end) : t0 + DEFAULT_STOP_MS;
      if (t1 <= nowMs) continue;
      let near = null;
      for (const p of pts) {
        const miles = milesBetween(p, s);
        if (miles <= radius && (!near || miles < near.miles)) near = { label: p.label, miles: Math.round(miles * 100) / 100 };
      }
      if (!near) continue;
      alerts.push({
        id: `${t.id}|${s.start}`,
        truckId: t.id,
        truckName: t.name,
        place: s.place || s.address || "",
        address: s.address || "",
        start: s.start,
        end: s.end || new Date(t1).toISOString(),
        lat: s.lat,
        lon: s.lon,
        near,
        live: t0 <= nowMs,
      });
    }
  }
  return alerts.sort((a, b) => Number(b.live) - Number(a.live) || a.start.localeCompare(b.start));
}
