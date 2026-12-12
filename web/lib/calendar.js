// Google Calendar schedules. Many truck sites embed a public Google Calendar
// in an iframe, which Tavily can't see inside. Google publishes every public
// calendar as an .ics feed, so we find the calendar id in the page HTML and
// read the feed directly.
import ical from "node-ical";

const ID_PATTERNS = [
  // ...calendar/embed?...src=<id>&...  (also with \u0026amp; escaping in JSON blobs)
  /calendar\\?\/embed\?[^"'<>\s]*?src=([^&"'\\<>\s]+)/gi,
  // bare ids like abc123@group.calendar.google.com or %40 encoded
  /([a-z0-9._-]+(?:%40|@)group\.calendar\.google\.com)/gi,
  // ical links already on the page
  /calendar\/ical\/([^/"'\s]+)\/public/gi,
];

export function findCalendarIds(html) {
  const ids = new Set();
  const text = String(html || "").replace(/\\u0026amp;|\\u0026|&amp;/g, "&");
  for (const re of ID_PATTERNS) {
    for (const m of text.matchAll(re)) {
      let id = m[1];
      try { id = decodeURIComponent(id); } catch { /* keep raw */ }
      id = id.trim();
      if (id.includes("@") && !id.includes(" ")) ids.add(id);
    }
  }
  return [...ids];
}

export function icsUrl(calendarId) {
  return `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendarId)}/public/basic.ics`;
}

/**
 * Read a public calendar and return stops between `from` and `to`.
 * Recurring events are expanded into one stop per day.
 */
export async function fetchCalendarStops(calendarId, { from, to } = {}) {
  const now = Date.now();
  from = from || new Date(now - 180 * 864e5); // keep ~6 months of history
  to = to || new Date(now + 90 * 864e5);
  const res = await fetch(icsUrl(calendarId), { headers: { "User-Agent": "food-truck-finder/0.1" } });
  if (!res.ok) throw new Error(`calendar feed returned ${res.status}`);
  const data = ical.parseICS(await res.text());

  const stops = [];
  for (const ev of Object.values(data)) {
    if (!ev || ev.type !== "VEVENT") continue;
    let instances = [];
    if (ev.rrule) {
      instances = ical.expandRecurringEvent(ev, { from, to });
    } else if (ev.start && ev.start >= from && ev.start <= to) {
      instances = [{ start: ev.start, end: ev.end, summary: ev.summary, location: ev.location }];
    }
    for (const inst of instances) {
      const summary = str(inst.summary ?? ev.summary);
      // "Busy", "Private" etc. are calendar placeholders, not stops.
      if (/^\s*(busy|private|private event|closed|tentative|off|day off|n\/?a|tbd|hold|blocked)\s*$/i.test(summary)) continue;
      const location = str(inst.location ?? ev.location);
      if (!inst.start) continue;
      stops.push({
        start: new Date(inst.start).toISOString(),
        end: inst.end ? new Date(inst.end).toISOString() : null,
        place: tidyPlace(summary),
        address: location,
        source: "Google Calendar",
        sourceUrl: icsUrl(calendarId),
      });
    }
  }
  stops.sort((a, b) => a.start.localeCompare(b.start));
  return stops;
}

function str(v) {
  if (v == null) return "";
  if (typeof v === "object" && "val" in v) return String(v.val);
  return String(v);
}

function tidyPlace(s) {
  const t = s.trim();
  // "DOWNTOWN SEATTLE" -> "Downtown Seattle", keep mixed case as is
  if (t && t === t.toUpperCase()) {
    return t.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\(([a-z])/g, (m, c) => "(" + c.toUpperCase());
  }
  return t;
}

/**
 * Many site builders (Squarespace, Wix, WordPress event plugins) list events
 * with an "Add to Google Calendar" link that carries the title, times and
 * address in its query string. Those links are structured data we can read
 * straight from the page HTML.
 */
export function parseCalendarTemplateLinks(html, sourceUrl) {
  const text = String(html || "").replace(/&amp;/g, "&").replace(/\\u0026/g, "&");
  const seen = new Set();
  const stops = [];
  for (const m of text.matchAll(/https?:\/\/(?:www\.)?google\.com\/calendar\/(?:render|event)\?[^"'<>\s]+/gi)) {
    let u;
    try { u = new URL(m[0]); } catch { continue; }
    if (u.searchParams.get("action") !== "TEMPLATE") continue;
    const dates = u.searchParams.get("dates") || "";
    const [a, b] = dates.split("/");
    const start = parseIcsDate(a);
    if (!start) continue;
    const end = parseIcsDate(b);
    const place = tidyPlace((u.searchParams.get("text") || "").replace(/\s+/g, " "));
    const address = (u.searchParams.get("location") || "").replace(/\s+/g, " ").trim();
    const key = start.toISOString() + place;
    if (seen.has(key)) continue;
    seen.add(key);
    stops.push({ start: start.toISOString(), end: end ? end.toISOString() : null, place, address: address || place, source: "Website event list", sourceUrl });
  }
  return stops;
}

// 20261212T190000Z, 20261212T110000 (local), or 20261212 (all day)
function parseIcsDate(s) {
  const m = String(s || "").match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = "11", mi = "00", sec = "00", z] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${sec}${z ? "Z" : "-08:00"}`;
  const dt = new Date(iso);
  return Number.isNaN(dt.getTime()) ? null : dt;
}
