// Seed the database with the Seattle-area trucks from the planning doc.
//   npm run db:seed    add seed data (skips merchants that already exist)
//   npm run db:reset   delete the database file, then seed
//
// NOTE: merchants, URLs and cuisines come from the doc. Locations are real
// neighborhoods with approximate coordinates, but the SCHEDULES ARE MADE UP
// sample data (confidence 0.3) until Tavily ingestion fills in real times.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DB_PATH, openDb, tx } from './client.js';
import { addPlace, createConsumer, followMerchant, getConsumer } from './consumers.js';
import { refreshUpdates } from './updates.js';
import { upsertLocation } from './locations.js';
import { createMerchant, getMerchant } from './merchants.js';
import { addRecurringSchedule, expandRecurring } from './schedules.js';
import { addSource } from './sources.js';
import { slugify } from './tags.js';

const SAMPLE = 0.3;
const MON = 1, TUE = 2, WED = 3, THU = 4, FRI = 5, SAT = 6;
const WEEKDAYS = [MON, TUE, WED, THU, FRI];
const cuisine = (...names) => names.map((name) => ({ type: 'cuisine', name }));
const dietary = (...names) => names.map((name) => ({ type: 'dietary', name }));

export const LOCATIONS = {
  downtown: { name: 'Downtown – 4th & Pine', kind: 'street', city: 'Seattle', state: 'WA', lat: 47.6114, lng: -122.3374 },
  slu: { name: 'South Lake Union – Westlake & Thomas', kind: 'office_park', city: 'Seattle', state: 'WA', lat: 47.6215, lng: -122.3384 },
  sandPoint: { name: 'Magnuson Park – Sand Point', kind: 'street', city: 'Seattle', state: 'WA', lat: 47.6815, lng: -122.2533 },
  roosevelt: { name: 'Roosevelt Station', kind: 'street', city: 'Seattle', state: 'WA', lat: 47.6763, lng: -122.3174 },
  shoreline: { name: 'Shoreline – Aurora Village', kind: 'street', city: 'Shoreline', state: 'WA', lat: 47.7745, lng: -122.3420 },
  fremontBrewery: { name: 'Fremont brewery row', kind: 'brewery', city: 'Seattle', state: 'WA', lat: 47.6490, lng: -122.3443 },
  sodo: { name: 'SoDo – 1st Ave S & Lander', kind: 'street', city: 'Seattle', state: 'WA', lat: 47.5797, lng: -122.3343 },
  tacoma: { name: 'Downtown Tacoma', kind: 'street', city: 'Tacoma', state: 'WA', lat: 47.2529, lng: -122.4443 },
  alki: { name: 'Marination Ma Kai (Alki)', kind: 'storefront', address: '1660 Harbor Ave SW', city: 'Seattle', state: 'WA', lat: 47.5865, lng: -122.3770 },
  burke: { name: 'Burke Museum café', kind: 'storefront', city: 'Seattle', state: 'WA', lat: 47.6606, lng: -122.3109 },
  nirvana: { name: 'Nirvana (Ballard)', kind: 'storefront', address: '5401 17th Ave NW', city: 'Seattle', state: 'WA', lat: 47.6680, lng: -122.3786 },
  milton: { name: 'Just A Pizza My Mind (Milton)', kind: 'storefront', city: 'Milton', state: 'WA', lat: 47.2482, lng: -122.3157 },
};

// stops: [locationKey, days[], start, end, unit_label?]
export const MERCHANTS = [
  {
    name: 'Where Ya At Matt', home_area: 'Seattle',
    description: "New Orleans soul food like po' boys and beignets. One of Seattle's original food trucks.",
    tags: cuisine('Cajun', 'Southern'),
    sources: [{ url: 'https://www.whereyaatmatt.com', type: 'website', is_primary: true }],
    stops: [['downtown', [TUE, THU], '11:00', '14:00'], ['fremontBrewery', [FRI], '17:00', '21:00']],
  },
  {
    name: 'Impeckable Chicken', home_area: 'Seattle',
    description: 'Fried chicken sandwiches. Several trucks: South Lake Union, north Seattle breweries and Tacoma.',
    tags: cuisine('Fried Chicken', 'American'),
    sources: [{ url: 'https://www.impeckablechicken.com', type: 'website', is_primary: true }],
    stops: [
      ['slu', WEEKDAYS, '11:00', '14:00', 'Truck 1'],
      ['tacoma', [TUE, WED, THU], '11:00', '14:00', 'Truck 2'],
      ['fremontBrewery', [SAT], '16:00', '21:00', 'Truck 1'],
    ],
  },
  {
    name: 'El Camión', home_area: 'Seattle',
    description: 'Mexican street tacos, burritos and tamales.',
    tags: [...cuisine('Mexican'), ...dietary('Vegetarian')],
    sources: [{ url: 'https://www.elcamionseattle.com', type: 'website', is_primary: true }],
    stops: [
      ['sandPoint', WEEKDAYS, '11:00', '15:00'],
      ['roosevelt', [MON, TUE, WED, THU, FRI, SAT], '11:00', '20:00'],
      ['shoreline', [WED, FRI, SAT], '11:00', '19:00'],
    ],
  },
  {
    name: 'Marination', home_area: 'Seattle',
    description: 'Hawaiian-Korean fusion. Started as a truck in 2009; now mostly restaurant locations.',
    tags: cuisine('Hawaiian', 'Korean'),
    sources: [{ url: 'https://marinationmobile.com', type: 'website', is_primary: true }],
    stops: [['alki', [0, ...WEEKDAYS, SAT], '11:00', '20:00']],
  },
  {
    name: 'Sunny Up', home_area: 'Seattle', status: 'catering_only',
    description: 'Breakfast egg sandwiches and coffee. As of 2026, private events and catering only.',
    tags: cuisine('Breakfast', 'Coffee'),
    sources: [{ url: 'https://www.sunnyupseattle.com', type: 'website', is_primary: true }],
    stops: [],
  },
  {
    name: 'Just A Pizza My Mind', home_area: 'South Sound',
    description: 'Award-winning wood-fired pizza based in Milton, with a drive-thru.',
    ordering_url: 'https://justapizzamymind.menufy.com',
    tags: cuisine('Pizza'),
    sources: [
      { url: 'https://justapizzamymind.com', type: 'website', is_primary: true },
      { url: 'https://justapizzamymind.menufy.com', type: 'ordering' },
    ],
    stops: [['milton', [WED, THU, FRI, SAT], '11:00', '20:00']],
  },
  {
    name: 'Nirvana', home_area: 'Seattle',
    description: 'Pizza and sandwiches in Ballard.',
    tags: cuisine('Pizza', 'Sandwiches'),
    sources: [{ url: 'https://www.nirvanapizzas.com', type: 'website', is_primary: true }],
    stops: [['nirvana', [TUE, WED, THU, FRI, SAT], '11:00', '21:00']],
  },
  {
    name: 'Off the Rez', home_area: 'Seattle',
    description: 'Native American frybread tacos and burgers. Truck roams Seattle; café in the Burke Museum. Posts truck locations on Facebook.',
    tags: cuisine('Native American'),
    sources: [], // No confirmed website or Facebook URL yet; add via the intake form.
    stops: [['burke', [TUE, WED, THU, FRI, SAT, 0], '10:00', '17:00'], ['sodo', [MON, WED], '11:00', '14:00']],
  },
  {
    name: "Tat's Truck", home_area: 'Seattle',
    description: "The food truck from Tat's Deli.",
    tags: cuisine('Deli', 'Sandwiches'),
    sources: [{ url: 'https://www.tatsdeli.com/tats-truck', type: 'website', is_primary: true }],
    stops: [['sodo', [TUE, THU], '11:00', '14:00']],
  },
  {
    name: "Anita's Mexican Food", home_area: 'Seattle',
    tags: cuisine('Mexican'),
    sources: [
      { url: 'https://anitasmexifood.com', type: 'website', is_primary: true },
      { url: 'https://www.facebook.com/profile.php?id=100054218061333', type: 'facebook' },
    ],
    stops: [],
  },
];

// The longer list from the doc: name + website only. No tags, descriptions or
// schedules yet; Tavily ingestion fills those in from each site.
// (Anita's Mexican Food is also on this list; it's covered above.)
export const DOC_TRUCKS = [
  ['Bai Tong on Wheels', 'https://baitongonwheels.com'],
  ['Blackstar Kebabs', 'https://blackstarkebab.com'],
  ['Bumbu Truck', 'https://bumbutruck.com'],
  ['Burrito Express', 'https://burritoexpress.us'],
  ['Caravan Crepes', 'https://caravanseattle.com'],
  ['CheBogz', 'https://chebogz.com'],
  ['Dump Truck / Plenty of Clouds', 'https://www.plentyofclouds.com/dump-truck'],
  ['El Chapulin Oaxaqueno', 'https://elchapulinoaxaqueno.com'],
  ['El Koreano', 'https://elkoreano.com'],
  ['Falafel Salam', 'https://falafelsalam.com'],
  ["Fat Zach's Pizza", 'https://fatzachspizza.com/food-truck'],
  ['Five Hooks Seafood', 'https://fivehooksseafood.com'],
  ['Good Morning Tacos', 'https://www.goodmorningtacos.co'],
  ['Hallava Falafel', 'https://hallavastreetfood.com'],
  ['Hawk Dogs', 'https://hawk-dogs.com'],
  ["Isidro's", 'https://www.isidros.com'],
  ['Johnny Slaws BBQ', 'https://johnnyslaws.com'],
  ['Kathmandu MoMoCha', 'https://kathmandumomocha.com'],
  ['La Chingona Taqueria', 'https://lachingonataqueria.com'],
  ['La Cocina de Jalisco', 'https://www.twobusytocook.com/lacocinadejalisco'],
  ["L'Italiano", 'https://www.wearelitaliano.com'],
  ['Mustard & Mischief', 'https://mustardnmischief.com'],
  ['NaanSense', 'https://naansensefoodtruck.com'],
  ['Outsider BBQ', 'https://outsiderbbq.com/food-truck'],
  ['Paparepas', 'https://paparepas.com'],
  ['Sharkbite Ceviche', 'https://sharkbiteceviches.com'],
  ['Silver Spork', 'https://www.silverspork.net'],
  ['Southern Taiwan', 'https://yangmamafood.com'],
  ['Taco Cortes', 'https://tacocortesllc.com'],
  ['Tacos El Tajin', 'https://www.eltajintacos.com'],
  ['The Box on Wheels', 'https://theboxonwheels.com'],
  ['The Roll Pod', 'https://www.therollpod.com'],
  ["Theo's Gyros", 'https://www.theosgyrosseattle.com'],
  ['Thai-U-Up', 'https://thaiuup.com'],
  ['Tolu Modern Fijian Cuisine', 'https://toluseattle.com'],
  ['Vandalz Taqueria', 'https://www.vandalzseattletaqueria.com'],
  ['WiseGuy', 'https://wiseguyfoodtruck.com'],
  ['Xochi', 'https://www.wearexochi.com'],
  // Instagram-only in the doc; names are guessed from the handles.
  ['La Costenita Cuisine', 'https://www.instagram.com/lacostenitacuisine/'],
  ['Swagg N Wagon', 'https://www.instagram.com/swaggnwagon/'],
  ['Pizza Maniac PNW', 'https://www.instagram.com/pizzamaniacpnw/'],
];

for (const [name, url] of DOC_TRUCKS) {
  const type = url.includes('instagram.com') ? 'instagram' : 'website';
  MERCHANTS.push({ name, home_area: 'Seattle', tags: [], sources: [{ url, type, is_primary: true }], stops: [] });
}

export const DIRECTORIES = ['https://www.seattlefoodtrucks.org', 'https://www.seattlefoodtruck.com'];

// Demo consumer: lives in Fremont, works in South Lake Union.
export const DEMO_CONSUMER = {
  display_name: 'Demo Consumer',
  email: 'demo@example.com',
  places: [
    { label: 'Home', lat: 47.6510, lng: -122.3505, radius_miles: 2 },
    { label: 'Work', lat: 47.6230, lng: -122.3380, radius_miles: 1 },
  ],
  follows: ['Where Ya At Matt', 'Impeckable Chicken', 'Nirvana', 'El Camión'],
};

/** Add the demo consumer unless it exists. Returns 1 if added, else 0. */
function seedDemoConsumer(db) {
  const { places, follows, ...fields } = DEMO_CONSUMER;
  if (getConsumer(db, fields.email)) return 0;
  const c = createConsumer(db, fields);
  for (const p of places) addPlace(db, c.id, p);
  for (const name of follows) followMerchant(db, c.id, slugify(name));
  return 1;
}

/** Insert seed data. Existing merchants (same slug) are skipped. Returns counts. */
export function seed(db, { from = new Date(), weeks = 2 } = {}) {
  return tx(db, () => {
    const locs = Object.fromEntries(Object.entries(LOCATIONS).map(([k, l]) => [k, upsertLocation(db, l)]));
    let merchants = 0;
    for (const { sources, stops, ...fields } of MERCHANTS) {
      if (getMerchant(db, slugify(fields.name))) continue;
      const m = createMerchant(db, { ...fields, website_url: sources.find((s) => s.type === 'website')?.url });
      merchants++;
      const sourceIds = sources.map((s) => addSource(db, { ...s, merchant_id: m.id }).id);
      for (const [locKey, days, start, end, unit] of stops) {
        for (const day of days) {
          addRecurringSchedule(db, {
            merchant_id: m.id, location_id: locs[locKey].id, day_of_week: day, start_time: start, end_time: end,
            unit_label: unit, confidence: SAMPLE, source_id: sourceIds[0],
          });
        }
      }
    }
    for (const url of DIRECTORIES) addSource(db, { url, type: 'directory' });
    const schedules = expandRecurring(db, { from, weeks });
    const consumers = seedDemoConsumer(db);
    const updates = refreshUpdates(db, { now: from });
    return { merchants, locations: Object.keys(locs).length, schedules, consumers, updates };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.env.DB_PATH || DEFAULT_DB_PATH;
  if (process.argv.includes('--reset')) {
    for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
  }
  const db = openDb(path);
  console.log(`Seeded ${path}:`, seed(db));
  db.close();
}
