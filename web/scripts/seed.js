// Seed trucks from the command line:
//   npm run seed                       -> Tat's Truck
//   npm run seed -- https://a.com ...  -> those sites
//   npm run seed -- --discover         -> Tavily search for Seattle truck sites, then ingest them
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, "..", "..", ".env"), quiet: true });

const { ingestTruck } = await import("../lib/ingest.js");
const { discoverTruckSites } = await import("../lib/tavily.js");

let urls = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (process.argv.includes("--discover")) {
  const sites = await discoverTruckSites();
  console.log(`Tavily found ${sites.length} candidate sites:`);
  for (const s of sites) console.log(`  ${s.url}  (${s.title})`);
  urls = urls.concat(sites.map((s) => s.url));
}
if (!urls.length) urls = ["https://www.tatsdeli.com/tats-truck"];

for (const url of urls) {
  console.log(`\n== ${url}`);
  try {
    const t = await ingestTruck(url, { log: (m) => console.log("  " + m) });
    console.log(`  -> ${t.name}: ${Object.keys(t.stops).length} stops, ${(t.menu || []).length} menu items`);
  } catch (e) {
    console.log(`  !! ${e.message}`);
  }
}
