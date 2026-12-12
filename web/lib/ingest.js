// The pipeline that turns one truck website into a truck profile:
//   Tavily extract -> calendar feed -> Claude parsing (+ image reading) -> geocoding
import { extractPages, findListings } from "./tavily.js";
import { enrichMedia } from "./media.js";
import { findCalendarIds, fetchCalendarStops, parseCalendarTemplateLinks } from "./calendar.js";
import { claudeEnabled, extractProfile, readScheduleImage } from "./claude.js";
import { geocodeStops } from "./geocode.js";
import { db, slugify, mergeStops } from "./store.js";

const UA = { "User-Agent": "Mozilla/5.0 (compatible; food-truck-finder/0.1)" };
const nowIso = () => new Date().toISOString();

async function fetchHtml(url) {
  try {
    const res = await fetch(url, { headers: UA, redirect: "follow" });
    return res.ok ? await res.text() : "";
  } catch {
    return "";
  }
}

function findSocials(html, text) {
  const blob = `${html}\n${text}`;
  const pick = (re) => {
    const m = blob.match(re);
    return m ? m[0].replace(/[\\"')\]]+$/, "") : "";
  };
  return {
    instagram: pick(/https?:\/\/(www\.)?instagram\.com\/[A-Za-z0-9_.]+\/?/),
    facebook: pick(/https?:\/\/(www\.)?facebook\.com\/[A-Za-z0-9_.\-]+\/?/),
    twitter: pick(/https?:\/\/(www\.)?(twitter|x)\.com\/[A-Za-z0-9_]+\/?/),
    yelp: pick(/https?:\/\/(www\.)?yelp\.com\/biz\/[A-Za-z0-9_\-]+/),
    tiktok: pick(/https?:\/\/(www\.)?tiktok\.com\/@[A-Za-z0-9_.]+/),
  };
}

function findMenuLinks(text, baseUrl) {
  const origin = new URL(baseUrl).origin;
  const links = new Set();
  for (const m of text.matchAll(/\((https?:\/\/[^)\s]+)\)/g)) {
    try {
      const u = new URL(m[1]);
      if (u.origin === origin && /menu/i.test(u.pathname) && u.href !== baseUrl) links.add(u.href.split("#")[0]);
    } catch { /* skip */ }
  }
  return [...links].slice(0, 2);
}

function findImages(html, extracted) {
  const urls = new Set(extracted);
  for (const m of String(html).matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) urls.add(m[1]);
  for (const m of String(html).matchAll(/https?:\/\/[^"'\s()]+\.(?:jpe?g|png|webp)(?:\?[^"'\s()]*)?/gi)) urls.add(m[0]);
  return [...urls].filter((u) => /^https?:/.test(u)).map((u) => u.replace(/&amp;/g, "&"));
}

// Heuristic menu parsing for when Claude isn't available.
function guessMenu(text) {
  const items = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[*_#>]/g, "").trim();
    const m = line.match(/^(.{3,60}?)\s*(?:\.{2,}|\s{2,}|\s-\s|\s)\s*\$\s?(\d{1,3}(?:\.\d{2})?)\s*$/);
    if (m && !/total|delivery|fee/i.test(m[1])) {
      items.push({ item: m[1].replace(/\.+$/, "").trim(), price: "$" + m[2], section: "", vegan: /vegan/i.test(m[1]), glutenFree: /\bgf\b|gluten/i.test(m[1]) });
    }
  }
  return items.slice(0, 40);
}

const CUISINE_WORDS = [
  ["Sandwiches", /sandwich|sub\b|hoagie|cheesesteak|deli\b/i], ["Mexican", /taco|burrito|quesadilla|mexican/i],
  ["Korean", /korean|bulgogi|kimchi/i], ["Vietnamese", /pho\b|banh mi|vietnam/i], ["Thai", /\bthai\b|pad thai/i],
  ["Japanese", /sushi|ramen|teriyaki|japanese/i], ["Indian", /curry|masala|indian|tikka/i], ["BBQ", /bbq|barbecue|brisket|smoke/i],
  ["Burgers", /burger/i], ["Pizza", /pizza/i], ["Hawaiian", /hawaii|poke|musubi/i], ["Mediterranean", /gyro|falafel|shawarma|mediterranean/i],
  ["Desserts", /dessert|ice cream|donut|crepe|waffle/i], ["Coffee", /espresso|coffee|latte/i], ["Vegan", /\bvegan\b|plant-based/i],
];
function guessCuisines(text) {
  const head = text.slice(0, 20000);
  return CUISINE_WORDS.filter(([, re]) => re.test(head)).map(([n]) => n).slice(0, 2);
}

const decodeEntities = (t) => String(t).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
const GENERIC = /^(home|schedule|truck schedule|food truck schedule|calendar|events?|menu|locations?|where to find us|find us|about|seattle|wa|washington|bellevue|.{0,2})$/i;
const titleCase = (t) => (t === t.toUpperCase() ? t.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()) : t);

function guessName(html, text, url) {
  const cands = [];
  const og = String(html).match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i);
  if (og) cands.push(og[1]);
  const title = String(html).match(/<title[^>]*>([^<]+)<\/title>/i);
  if (title) cands.push(...decodeEntities(title[1]).split(/\s[|\-–—:]\s/));
  // A nav link pointing at this exact page often carries the truck's name.
  const esc = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const nav = text.match(new RegExp("\\[([^\\]]{2,40})\\]\\(" + esc + "\\)"));
  if (nav) cands.push(nav[1]);
  const h1 = text.match(/^#\s+(.+)$/m);
  if (h1) cands.push(h1[1]);
  for (const c of cands) {
    const t = decodeEntities(c).replace(/\s+/g, " ").trim();
    if (t && !GENERIC.test(t)) return titleCase(t);
  }
  return new URL(url).hostname.replace(/^www\./, "").split(".")[0];
}

function ratingFrom(listings, name) {
  const key = name.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ")[0];
  for (const l of listings) {
    // Only a listing page for this business, not a search or "best of" page.
    if (!/yelp\.com\/biz\/|google\.com\/maps\/place|foursquare\.com\/v\//.test(l.url)) continue;
    if (key && !l.title.toLowerCase().replace(/[^a-z0-9 ]/g, "").includes(key)) continue;
    const m = `${l.title} ${l.snippet}`.match(/\b([1-5]\.\d)\s*(?:stars?|\/\s*5|★)?\s*(?:\(|from|-|·|,)?\s*(\d[\d,]{0,6})\s+reviews?/i);
    if (m && Number(m[1]) <= 5) return { rating: Number(m[1]), reviews: Number(m[2].replace(/,/g, "")), ratingSource: l.url };
  }
  return {};
}

function stopFromParsed(s, source, sourceUrl) {
  if (!s.date) return null;
  const start = new Date(`${s.date}T${s.startTime || "11:00"}:00-08:00`);
  const end = s.endTime ? new Date(`${s.date}T${s.endTime}:00-08:00`) : null;
  if (Number.isNaN(start.getTime())) return null;
  return { start: start.toISOString(), end: end ? end.toISOString() : null, place: s.place, address: s.address || s.place, source, sourceUrl };
}

/**
 * Build or refresh a truck from its website. `log` receives progress lines so
 * the intake form can show each step as it happens.
 */
export async function ingestTruck(url, { log = () => {}, submittedBy = "search", known = null } = {}) {
  url = new URL(url).href;
  const sources = [];

  log("Reading the website with Tavily");
  const [pages, html] = await Promise.all([extractPages([url]).catch((e) => { log(`Tavily extract failed: ${e.message}`); return []; }), fetchHtml(url)]);
  let text = pages[0]?.text || "";
  const images = findImages(html, pages[0]?.images || []);
  if (text) sources.push({ src: "Truck website", field: "profile, contact", url, when: nowIso() });

  const menuLinks = findMenuLinks(text, url);
  if (menuLinks.length) {
    log(`Reading the menu page${menuLinks.length > 1 ? "s" : ""}`);
    const menuPages = await extractPages(menuLinks).catch(() => []);
    for (const p of menuPages) {
      text += `\n\n--- MENU PAGE ${p.url} ---\n${p.text}`;
      sources.push({ src: "Menu page", field: "menu", url: p.url, when: nowIso() });
    }
  }

  let profile = null;
  if (claudeEnabled() && text) {
    log("Asking Claude to pull out the name, cuisine, menu and schedule");
    try {
      profile = await extractProfile({ url, text: text.slice(0, 60000), imageUrls: images });
    } catch (e) {
      log(`Claude couldn't read the page: ${e.message}`);
    }
  }

  // `known` is curated info (e.g. the repo's seed list); it wins over guesses.
  const name = known?.name || profile?.name || guessName(html, text, url);
  const id = slugify(name);
  const truck = db.trucks[id] || { id, createdAt: nowIso(), stops: {} };
  Object.assign(truck, {
    name,
    website: url,
    cuisines: profile?.cuisines?.length ? profile.cuisines : known?.cuisines?.length ? known.cuisines : truck.cuisines?.length ? truck.cuisines : guessCuisines(text),
    description: profile?.description || known?.description || truck.description || "",
    vegan: profile ? profile.hasVeganOptions : known?.vegan || (truck.vegan ?? /\bvegan\b/i.test(text)),
    glutenFree: profile ? profile.hasGlutenFreeOptions : truck.glutenFree ?? /gluten[- ]free|\bgf\b/i.test(text),
    phone: profile?.phone || truck.phone || (text.match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/) || [""])[0],
    email: profile?.email || truck.email || (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/i) || [""])[0].toLowerCase(),
    orderUrl: profile?.orderUrl || known?.orderUrl || truck.orderUrl || "",
    socials: { ...(truck.socials || {}), ...Object.fromEntries(Object.entries(findSocials(html, text)).filter(([, v]) => v)) },
    submittedBy: truck.submittedBy || submittedBy,
    updatedAt: nowIso(),
  });
  const menu = profile?.menu?.length ? profile.menu : guessMenu(text);
  if (menu.length) truck.menu = menu;

  // Schedules: calendar feed first, then dated text, then the schedule image.
  let added = 0;
  const calendarIds = findCalendarIds(html + "\n" + text);
  truck.calendarIds = calendarIds;
  for (const cal of calendarIds) {
    log("Found a Google Calendar on the page, reading its schedule feed");
    try {
      const stops = await fetchCalendarStops(cal);
      added += mergeStops(truck, stops);
      sources.push({ src: "Google Calendar", field: `${stops.length} stops`, url: stops[0]?.sourceUrl || url, when: nowIso() });
    } catch (e) {
      log(`Calendar feed failed: ${e.message}`);
    }
  }
  const listed = parseCalendarTemplateLinks(html, url);
  if (listed.length) {
    log(`Found ${listed.length} events with calendar links on the page`);
    added += mergeStops(truck, listed);
    sources.push({ src: "Website event list", field: `${listed.length} stops`, url, when: nowIso() });
  }
  if (profile?.stops?.length) {
    const stops = profile.stops.map((s) => stopFromParsed(s, "Website text", url)).filter(Boolean);
    added += mergeStops(truck, stops);
  }
  const scheduleImage = profile?.scheduleImageUrl || images.find((u) => /schedul|calendar|menu/i.test(decodeURIComponent(u)));
  truck.scheduleImage = scheduleImage || truck.scheduleImage || "";
  if (!calendarIds.length && !listed.length && scheduleImage && claudeEnabled()) {
    log("Reading the schedule image with Claude");
    try {
      const read = await readScheduleImage(scheduleImage, name);
      added += mergeStops(truck, read.stops.map((s) => stopFromParsed(s, "Schedule image", scheduleImage)).filter(Boolean));
      if (read.menu.length && !(truck.menu || []).length) truck.menu = read.menu;
      sources.push({ src: "Schedule image", field: "stops, menu", url: scheduleImage, when: nowIso() });
    } catch (e) {
      log(`Couldn't read the image: ${e.message}`);
    }
  }

  let webImages = [];
  log("Looking for review and social pages with Tavily");
  try {
    const listings = await findListings(name);
    const pickUrl = (re) => listings.find((l) => re.test(l.url))?.url || "";
    truck.socials.yelp ||= pickUrl(/yelp\.com\/biz/);
    truck.socials.instagram ||= pickUrl(/instagram\.com\/[^/]+\/?$/);
    truck.socials.facebook ||= pickUrl(/facebook\.com\/[^/]+\/?$/);
    truck.socials.foursquare ||= pickUrl(/foursquare\.com\/v\//);
    truck.socials.nextdoor ||= pickUrl(/nextdoor\.com\/pages\//);
    Object.assign(truck, ratingFrom(listings, name));
    webImages = listings.images || [];
    if (listings.length) sources.push({ src: "Tavily search", field: "review and social links", url: `https://www.google.com/search?q=${encodeURIComponent(name + " food truck")}`, when: nowIso() });
  } catch (e) {
    log(`Listing search failed: ${e.message}`);
  }

  enrichMedia(truck, { html, text, images, webImages, url });
  if (truck.photos.length) log(`Found ${truck.photos.length} photos`);

  log("Placing stops on the map");
  await geocodeStops(truck);

  truck.sources = mergeSources(truck.sources || [], sources);
  db.trucks[id] = truck;
  db.saveTrucks();
  log(`Done: ${Object.keys(truck.stops).length} stops saved (${added} new)`);
  return truck;
}

function mergeSources(old, fresh) {
  const out = new Map(old.map((s) => [s.src + s.url, s]));
  for (const s of fresh) out.set(s.src + s.url, s);
  return [...out.values()];
}

/** Re-read only the calendar feeds, for a quick schedule refresh. */
export async function refreshSchedules(truck) {
  let added = 0;
  for (const cal of truck.calendarIds || []) {
    added += mergeStops(truck, await fetchCalendarStops(cal));
  }
  await geocodeStops(truck);
  truck.updatedAt = nowIso();
  db.saveTrucks();
  return added;
}
