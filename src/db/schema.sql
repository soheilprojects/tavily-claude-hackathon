-- Vendor (merchant) data model. SQLite.
-- ids: TEXT uuid. Timestamps: ISO-8601 UTC strings. Enums: CHECK constraints.
-- Every statement is idempotent so openDb() can run this file on every start.

CREATE TABLE IF NOT EXISTS merchants (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,
  name               TEXT NOT NULL,
  description        TEXT,
  status             TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active','catering_only','seasonal','inactive','closed')),
  website_url        TEXT,
  ordering_url       TEXT,
  phone              TEXT,
  email              TEXT,
  logo_url           TEXT,
  price_level        INTEGER CHECK (price_level BETWEEN 1 AND 4),
  home_area          TEXT,
  claimed_by_user_id TEXT,                 -- v2: vendor claims their page
  last_verified_at   TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
  id   TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('cuisine','dietary')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  UNIQUE (type, slug)
);

CREATE TABLE IF NOT EXISTS merchant_tags (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  tag_id      TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (merchant_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_merchant_tags_tag ON merchant_tags(tag_id);

CREATE TABLE IF NOT EXISTS locations (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'street'
                  CHECK (kind IN ('street','brewery','office_park','market','event','storefront')),
  address         TEXT,
  city            TEXT,
  state           TEXT,
  postal_code     TEXT,
  lat             REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng             REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  timezone        TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  google_place_id TEXT UNIQUE,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_locations_lat_lng ON locations(lat, lng);

CREATE TABLE IF NOT EXISTS merchant_sources (
  id                TEXT PRIMARY KEY,
  merchant_id       TEXT REFERENCES merchants(id) ON DELETE CASCADE, -- NULL for directories
  type              TEXT NOT NULL
                    CHECK (type IN ('website','facebook','instagram','yelp','google_maps',
                                    'foursquare','nextdoor','directory','ordering','other')),
  url               TEXT NOT NULL UNIQUE,
  external_id       TEXT,
  is_primary        INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  rating            REAL,
  review_count      INTEGER,
  crawl_enabled     INTEGER NOT NULL DEFAULT 1 CHECK (crawl_enabled IN (0,1)),
  last_crawled_at   TEXT,
  last_crawl_status TEXT CHECK (last_crawl_status IN ('ok','error','unchanged')),
  content_hash      TEXT,
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sources_merchant ON merchant_sources(merchant_id);

CREATE TABLE IF NOT EXISTS merchant_recurring_schedules (
  id          TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL REFERENCES locations(id),
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0 = Sunday
  start_time  TEXT NOT NULL,   -- 'HH:MM' local to the location
  end_time    TEXT NOT NULL,   -- 'HH:MM'; earlier than start_time means it ends after midnight
  valid_from  TEXT,            -- 'YYYY-MM-DD' local
  valid_until TEXT,            -- 'YYYY-MM-DD' local, inclusive
  unit_label  TEXT,            -- copied to generated schedules (e.g. 'Truck 2')
  confidence  REAL NOT NULL DEFAULT 0.5 CHECK (confidence BETWEEN 0 AND 1),
  source_id   TEXT REFERENCES merchant_sources(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recurring_merchant ON merchant_recurring_schedules(merchant_id);

CREATE TABLE IF NOT EXISTS merchant_schedules (
  id                    TEXT PRIMARY KEY,
  merchant_id           TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  location_id           TEXT NOT NULL REFERENCES locations(id),
  starts_at             TEXT NOT NULL,
  ends_at               TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'scheduled'
                        CHECK (status IN ('scheduled','confirmed','cancelled')),
  unit_label            TEXT,
  recurring_schedule_id TEXT REFERENCES merchant_recurring_schedules(id) ON DELETE CASCADE,
  source_id             TEXT REFERENCES merchant_sources(id) ON DELETE SET NULL,
  confidence            REAL NOT NULL DEFAULT 0.5 CHECK (confidence BETWEEN 0 AND 1),
  notes                 TEXT,
  created_at            TEXT NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_schedules_starts ON merchant_schedules(starts_at);
CREATE INDEX IF NOT EXISTS idx_schedules_merchant ON merchant_schedules(merchant_id);
-- One generated row per recurring rule per start time (makes expansion idempotent).
CREATE UNIQUE INDEX IF NOT EXISTS uq_schedules_recurring_start
  ON merchant_schedules(recurring_schedule_id, starts_at)
  WHERE recurring_schedule_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS merchant_submissions (
  id                TEXT PRIMARY KEY,
  submitted_url     TEXT NOT NULL,
  submitted_name    TEXT,
  notes             TEXT,
  submitter_user_id TEXT,
  submitter_email   TEXT,
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','approved','rejected','duplicate')),
  merchant_id       TEXT REFERENCES merchants(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL,
  reviewed_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON merchant_submissions(status);

-- ---------------------------------------------------------------- consumers

CREATE TABLE IF NOT EXISTS consumers (
  id           TEXT PRIMARY KEY,
  display_name TEXT,
  email        TEXT UNIQUE,
  timezone     TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- Places a consumer cares about ("Home", "Work"), each with its own radius.
CREATE TABLE IF NOT EXISTS consumer_places (
  id           TEXT PRIMARY KEY,
  consumer_id  TEXT NOT NULL REFERENCES consumers(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,
  lat          REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng          REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_miles REAL NOT NULL DEFAULT 2 CHECK (radius_miles > 0),
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_consumer_places_consumer ON consumer_places(consumer_id);

CREATE TABLE IF NOT EXISTS consumer_follows (
  consumer_id TEXT NOT NULL REFERENCES consumers(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  notify      INTEGER NOT NULL DEFAULT 1 CHECK (notify IN (0,1)),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (consumer_id, merchant_id)
);
CREATE INDEX IF NOT EXISTS idx_consumer_follows_merchant ON consumer_follows(merchant_id);

-- Update feed. One row per consumer per stop per kind, so generation is idempotent.
CREATE TABLE IF NOT EXISTS consumer_updates (
  id             TEXT PRIMARY KEY,
  consumer_id    TEXT NOT NULL REFERENCES consumers(id) ON DELETE CASCADE,
  merchant_id    TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  schedule_id    TEXT NOT NULL REFERENCES merchant_schedules(id) ON DELETE CASCADE,
  place_id       TEXT REFERENCES consumer_places(id) ON DELETE SET NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('nearby_stop','stop_cancelled')),
  distance_miles REAL,
  starts_at      TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  seen_at        TEXT,
  UNIQUE (consumer_id, schedule_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_consumer_updates_consumer ON consumer_updates(consumer_id, created_at);
