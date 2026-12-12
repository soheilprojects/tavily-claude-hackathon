// Look up road routes for every pair of consecutive stops (last 60 days to
// next 60 days), so the map and the static site have them ready.
//   npm run warm:routes
import { db } from "../lib/store.js";
import { roadLeg } from "../lib/route.js";

const lo = Date.now() - 60 * 864e5, hi = Date.now() + 60 * 864e5;
const pairs = new Map();
for (const t of Object.values(db.trucks)) {
  const s = Object.values(t.stops || {}).filter((x) => x.lat != null).sort((a, b) => a.start.localeCompare(b.start))
    .filter((x) => { const d = Date.parse(x.start); return d > lo && d < hi; });
  for (let i = 1; i < s.length; i++) {
    const a = [s[i - 1].lat, s[i - 1].lon], b = [s[i].lat, s[i].lon];
    pairs.set([...a, ...b].map((n) => n.toFixed(4)).join(","), [a, b]);
  }
}
console.log(`${pairs.size} legs to look up (cached ones are instant)`);
let ok = 0;
for (const [a, b] of pairs.values()) if (await roadLeg(a, b)) ok++;
await new Promise((r) => setTimeout(r, 6000)); // let the cache flush
console.log(`${ok} legs have road routes`);
process.exit(0);
