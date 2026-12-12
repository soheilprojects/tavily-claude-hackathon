import { test } from "node:test";
import assert from "node:assert/strict";
import { todayAlerts, localDay } from "../lib/notify.js";

const BALLARD = { lat: 47.6666, lon: -122.3712 };
const HOME = { label: "Home", lat: 47.668, lon: -122.384 }; // ~0.6 mi from BALLARD
const WORK = { label: "Work", lat: 47.6235, lon: -122.3366 }; // South Lake Union, ~3.4 mi away
const NOW = new Date("2026-12-12T18:00:00Z"); // 10 AM in Seattle

const stop = (start, end, at = BALLARD, place = "Stoup Brewery Ballard") => ({ start, end, place, address: "1108 NW 52nd St", ...at });
const trucks = [
  { id: "tats", name: "Tat's Truck", stops: { a: stop("2026-12-12T21:00:00.000Z", "2026-12-13T03:30:00.000Z") } },
  { id: "other", name: "Other", stops: [stop("2026-12-12T20:00:00.000Z", "2026-12-12T23:00:00.000Z")] },
];
const run = (o = {}) => todayAlerts({ trucks, followIds: ["tats"], places: [HOME], radius: 1.5, now: NOW, ...o });

test("followed truck parking within the radius today gives one alert", () => {
  const a = run();
  assert.equal(a.length, 1);
  assert.equal(a[0].id, "tats|2026-12-12T21:00:00.000Z");
  assert.equal(a[0].truckName, "Tat's Truck");
  assert.equal(a[0].near.label, "Home");
  assert.ok(a[0].near.miles > 0.4 && a[0].near.miles < 1);
  assert.equal(a[0].live, false);
});

test("trucks you don't follow never alert", () => {
  assert.deepEqual(run({ followIds: [] }), []);
  assert.deepEqual(run({ followIds: ["other"] }).map((x) => x.truckId), ["other"]);
});

test("outside the radius or with no places gives nothing", () => {
  assert.deepEqual(run({ places: [WORK] }), []);
  assert.deepEqual(run({ radius: 0.25 }), []);
  assert.deepEqual(run({ places: [] }), []);
});

test("tomorrow's stops and stops that already ended are skipped", () => {
  const t = [{ id: "tats", name: "T", stops: [
    stop("2026-12-13T19:00:00.000Z", "2026-12-13T22:00:00.000Z"), // tomorrow in Seattle
    stop("2026-12-12T15:00:00.000Z", "2026-12-12T17:00:00.000Z"), // this morning, over
  ] }];
  assert.deepEqual(run({ trucks: t }), []);
});

test("today means today in Seattle, not in UTC", () => {
  assert.equal(localDay("2026-12-13T03:30:00Z"), "2026-12-12");
  // 5 PM PT on Dec 12 is already Dec 13 in UTC; it still counts as today.
  const t = [{ id: "tats", name: "T", stops: [stop("2026-12-13T01:00:00.000Z", "2026-12-13T04:00:00.000Z")] }];
  assert.equal(run({ trucks: t }).length, 1);
  // 8 AM UTC on Dec 12 is midnight PT on Dec 12; an evening-before stop (Dec 11 PT) is not today.
  const y = [{ id: "tats", name: "T", stops: [stop("2026-12-12T07:00:00.000Z", "2026-12-12T19:00:00.000Z")] }];
  assert.equal(run({ trucks: y }).length, 0);
});

test("the nearest place wins and live stops come first", () => {
  const t = [{ id: "tats", name: "T", stops: [
    stop("2026-12-12T21:00:00.000Z", "2026-12-12T23:00:00.000Z"),
    stop("2026-12-12T17:00:00.000Z", "2026-12-12T19:00:00.000Z", WORK, "SLU"),
  ] }];
  const a = run({ trucks: t, places: [HOME, WORK], radius: 5 });
  assert.equal(a.length, 2);
  assert.equal(a[0].place, "SLU");
  assert.equal(a[0].live, true);
  assert.equal(a[0].near.label, "Work");
  assert.equal(a[1].near.label, "Home");
});

test("stops without coordinates or an end time are handled", () => {
  const t = [{ id: "tats", name: "T", stops: [
    { start: "2026-12-12T19:00:00.000Z", place: "Somewhere" },
    { start: "2026-12-12T16:00:00.000Z", place: "Ballard", ...BALLARD }, // no end: assume 3 h, so live at 10 AM
  ] }];
  const a = run({ trucks: t });
  assert.equal(a.length, 1);
  assert.equal(a[0].live, true);
  assert.equal(a[0].end, "2026-12-12T19:00:00.000Z");
});
