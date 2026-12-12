// Tavily: find food truck websites (search) and read them (extract).
import { tavily } from "@tavily/core";

let client = null;
function getClient() {
  if (!client) client = tavily({ apiKey: process.env.TAVILY_API_KEY, clientName: "food-truck-finder" });
  return client;
}

// Sites that list many trucks, or that block automated reading. We want each
// truck's own website, so these are skipped as seed results.
const AGGREGATORS = [
  "streetfoodfinder.com", "yelp.com", "facebook.com", "instagram.com", "tripadvisor.com",
  "seattlefoodtruck.com", "roaminghunger.com", "reddit.com", "google.com", "doordash.com",
  "ubereats.com", "grubhub.com", "foursquare.com", "nextdoor.com", "x.com", "twitter.com",
  "tiktok.com", "youtube.com", "seattletimes.com", "thestranger.com", "eater.com",
  "seattlemet.com", "timeout.com", "wikipedia.org", "mapquest.com", "square.site",
  "toasttab.com", "linkedin.com", "pinterest.com", "bestfoodtrucks.com", "foodtruckvibes.com",
];

export function isAggregator(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return AGGREGATORS.some((d) => host === d || host.endsWith("." + d));
  } catch {
    return true;
  }
}

const SEED_QUERIES = [
  "Seattle food truck schedule calendar official website",
  "Seattle food truck where to find us this week",
  "Seattle food truck locations schedule breweries",
  "Bellevue food truck weekly schedule website",
];

/** Search for candidate truck websites. Returns unique sites with a title and snippet. */
export async function discoverTruckSites({ queries = SEED_QUERIES, maxResults = 10 } = {}) {
  const seen = new Map();
  for (const q of queries) {
    const res = await getClient().search(q, {
      maxResults,
      searchDepth: "basic",
      excludeDomains: AGGREGATORS,
    });
    for (const r of res.results || []) {
      if (isAggregator(r.url)) continue;
      const origin = new URL(r.url).origin;
      if (!seen.has(origin)) {
        seen.set(origin, { url: r.url, title: r.title, snippet: (r.content || "").slice(0, 240), query: q });
      }
    }
  }
  return [...seen.values()];
}

/** Read one or more pages. Returns [{url, text, images}] for pages that worked. */
export async function extractPages(urls) {
  const res = await getClient().extract(urls, { extractDepth: "advanced", format: "markdown", includeImages: true });
  return (res.results || []).map((r) => ({
    url: r.url,
    text: r.rawContent || r.raw_content || "",
    images: r.images || [],
  }));
}

/** Look for a truck's listings on review and social sites (links and snippets only). */
export async function findListings(name, city = "Seattle") {
  const res = await getClient().search(`"${name}" food truck ${city} Yelp Instagram Facebook`, {
    maxResults: 10,
    searchDepth: "basic",
    includeImages: true,
    includeImageDescriptions: true,
  });
  const out = (res.results || []).map((r) => ({ url: r.url, title: r.title, snippet: (r.content || "").slice(0, 300) }));
  out.images = res.images || [];
  return out;
}
