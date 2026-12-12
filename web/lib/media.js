// Photos and menu details found on a truck's own pages (and, carefully, the web).
// Nothing here is generated: every image is a URL we found.

const SKIP = /logo|icon|favicon|sprite|badge|avatar|button|pixel|placeholder|spinner|loader|qr|map|schedul|calendar|flag|payment|visa|mastercard|doordash|ubereats|grubhub|yelp|instagram|facebook|twitter|tiktok|google|apple|play-store|app-store|\.svg|\.gif|data:/i;
const IMG = /\.(jpe?g|png|webp)(\?|$)|format=(jpe?g|png|webp)|images\.squarespace-cdn|wixstatic|cloudinary|ctfassets|imgix|shopify/i;

const decode = (t) => String(t || "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'");
const norm = (s) => String(s || "").toLowerCase().replace(/&amp;/g, "&").replace(/[^a-z0-9]+/g, " ").trim();
const keyOf = (u) => {
  try { const x = new URL(u); return (x.host + x.pathname).replace(/[-_](\d{2,4}x\d{2,4}|scaled|thumb|small|large)(?=\.)/i, "").toLowerCase(); } catch { return u; }
};

/** <img> tags with their alt text and the biggest srcset candidate. */
export function imgTags(html, baseUrl) {
  const out = [];
  for (const m of String(html || "").matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const attr = (n) => (tag.match(new RegExp(`\\s${n}=["']([^"']*)["']`, "i")) || [])[1] || "";
    let src = attr("data-src") || attr("data-image") || attr("src");
    const srcset = attr("srcset") || attr("data-srcset");
    if (srcset) {
      const best = srcset.split(",").map((s) => s.trim().split(/\s+/)).sort((a, b) => parseInt(b[1] || 0) - parseInt(a[1] || 0))[0];
      if (best?.[0]) src = best[0];
    }
    if (!src) continue;
    try { src = new URL(src.replace(/&amp;/g, "&"), baseUrl).href; } catch { continue; }
    const w = parseInt(attr("width") || "0", 10);
    out.push({ src, alt: decode(attr("alt")), small: w > 0 && w < 120 });
  }
  return out;
}

export function enrichMedia(truck, { html = "", text = "", images = [], webImages = [], url }) {
  const tags = imgTags(html, url);
  const og = (String(html).match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i) || [])[1];
  const seen = new Set();
  const photos = [];
  const add = (src, from, caption = "") => {
    if (!src || !/^https?:/.test(src) || SKIP.test(src) || SKIP.test(caption) || !IMG.test(src)) return;
    const k = keyOf(src);
    if (seen.has(k)) return;
    seen.add(k);
    photos.push({ url: src, from, caption: caption.slice(0, 120) });
  };
  for (const t of tags) if (!t.small) add(t.src, "Truck website", t.alt);
  for (const u of images) add(u, "Truck website");
  if (og) add(og.replace(/&amp;/g, "&"), "Truck website");
  // Web images only when Tavily's description names this truck.
  const nameRe = new RegExp(norm(truck.name).split(" ").filter((w) => w.length > 2).slice(0, 3).join(".*"), "i");
  for (const w of webImages) {
    const d = typeof w === "string" ? "" : w.description || "";
    const u = typeof w === "string" ? w : w.url;
    if (d && nameRe.test(norm(d))) add(u, "Web search", d);
  }
  if (photos.length) truck.photos = photos.slice(0, 12);
  else truck.photos ||= [];

  // Menu items: match an <img> whose alt text or file name names the item,
  // and flag items the page calls popular, a favorite, a best seller...
  const lines = String(text).split("\n");
  for (const m of truck.menu || []) {
    const n = norm(m.item);
    if (n.length < 4) continue;
    if (!m.image) {
      const hit = tags.find((t) => !SKIP.test(t.src) && IMG.test(t.src) && (norm(t.alt).includes(n) || norm(decodeURIComponent(t.src.split("/").pop())).includes(n)));
      if (hit) m.image = hit.src;
    }
    if (m.popular == null) {
      const i = lines.findIndex((l) => norm(l).includes(n));
      const near = i >= 0 ? lines.slice(Math.max(0, i - 1), i + 3).join(" ") : "";
      m.popular = /popular|fan fav|favou?rite|best ?sell|signature|must[- ]try|recommended|famous|award/i.test(near);
    }
  }
  return truck;
}
