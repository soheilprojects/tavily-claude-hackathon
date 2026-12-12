// Seed trucks from the command line:
//   npm run seed                       -> Tat's Truck
//   npm run seed -- https://a.com ...  -> those sites
//   npm run seed -- --repo             -> the trucks in the repo's src/db/seed.js list
//   npm run seed -- --discover         -> Tavily search for Seattle truck sites, then ingest them
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, "..", "..", ".env"), quiet: true });

const { ingestTruck } = await import("../lib/ingest.js");
const { discoverTruckSites } = await import("../lib/tavily.js");

const jobs = process.argv.slice(2).filter((a) => !a.startsWith("--")).map((url) => ({ url }));

if (process.argv.includes("--repo")) {
  // Curated list from the data layer. Its schedules are samples, so we only
  // take names, descriptions and tags, and read real schedules from each site.
  const { MERCHANTS } = await import(pathToFileURL(path.join(here, "..", "..", "src", "db", "seed.js")).href);
  for (const m of MERCHANTS) {
    const site = m.sources.find((s) => s.type === "website")?.url;
    if (!site) {
      // No website: list it anyway with what the curated list knows.
      const { db, slugify } = await import("../lib/store.js");
      const id = slugify(m.name);
      const social = (type) => m.sources.find((s) => s.type === type)?.url || "";
      db.trucks[id] ||= { id, stops: {}, sources: [], menu: [], photos: [] };
      Object.assign(db.trucks[id], {
        name: m.name, description: m.description || "", website: "",
        cuisines: m.tags.filter((t) => t.type === "cuisine").map((t) => t.name),
        socials: { ...(db.trucks[id].socials || {}), instagram: social("instagram"), facebook: social("facebook") },
        submittedBy: "repo list",
      });
      db.saveTrucks();
      console.log(`(listed ${m.name} without a website; no schedule source yet)`);
      continue;
    }
    jobs.push({
      url: site,
      known: {
        name: m.name,
        description: m.description,
        cuisines: m.tags.filter((t) => t.type === "cuisine").map((t) => t.name),
        vegan: m.tags.some((t) => /vegan|vegetarian/i.test(t.name)),
        orderUrl: m.ordering_url,
      },
    });
  }
}
if (process.argv.includes("--discover")) {
  const sites = await discoverTruckSites();
  console.log(`Tavily found ${sites.length} candidate sites:`);
  for (const s of sites) console.log(`  ${s.url}  (${s.title})`);
  jobs.push(...sites.map((s) => ({ url: s.url })));
}
if (!jobs.length) jobs.push({ url: "https://www.tatsdeli.com/tats-truck" });

for (const { url, known } of jobs) {
  console.log(`\n== ${url}`);
  try {
    const t = await ingestTruck(url, { log: (m) => console.log("  " + m), known });
    console.log(`  -> ${t.name}: ${Object.keys(t.stops).length} stops, ${(t.menu || []).length} menu items`);
  } catch (e) {
    console.log(`  !! ${e.message}`);
  }
}
