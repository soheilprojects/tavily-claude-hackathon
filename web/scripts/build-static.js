// Build a read-only snapshot of the site for GitHub Pages (or any static host):
//   npm run build:static   -> web/dist/
// Copies public/, writes the truck data and cached road routes as JSON, and
// marks the page static. No API keys or .env values are read or written.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const out = path.join(root, "dist");
const read = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : d);

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, "public"), out, { recursive: true });
fs.mkdirSync(path.join(out, "data"), { recursive: true });

const trucks = Object.values(read(path.join(root, "data", "trucks.json"), {})).map((t) => ({
  ...t,
  stops: Object.values(t.stops || {}).sort((a, b) => a.start.localeCompare(b.start)),
  followers: 0,
}));
fs.writeFileSync(path.join(out, "data", "trucks.json"), JSON.stringify(trucks));
fs.writeFileSync(path.join(out, "data", "routes.json"), JSON.stringify(read(path.join(root, "data", "routecache.json"), {})));

const index = path.join(out, "index.html");
fs.writeFileSync(index, fs.readFileSync(index, "utf8")
  .replace("<html", '<html data-static="1"')
  .replace('<script src="app.js"', '<script src="static-mode.js"></script>\n<script src="app.js"'));
fs.writeFileSync(path.join(out, ".nojekyll"), "");
console.log(`Static site: ${out} (${trucks.length} trucks, ${Object.keys(read(path.join(out, "data", "routes.json"), {})).length} cached routes)`);
