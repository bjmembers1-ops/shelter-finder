import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { inferRegion } from './validation.mjs';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS shelters (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL,
      contact_name TEXT NOT NULL, email TEXT NOT NULL, website TEXT, phone TEXT NOT NULL,
      location TEXT NOT NULL, location_key TEXT NOT NULL, photo TEXT,
      region TEXT CHECK(region IS NULL OR region IN ('seoul','jeju')),
      scored INTEGER NOT NULL CHECK(scored IN (0,1)), main_type TEXT NOT NULL,
      animal_types TEXT NOT NULL CHECK(json_valid(animal_types)),
      animals INTEGER CHECK(animals BETWEEN 0 AND 25), workers INTEGER CHECK(workers BETWEEN 0 AND 25),
      food INTEGER CHECK(food BETWEEN 0 AND 25), space INTEGER CHECK(space BETWEEN 0 AND 25),
      latitude REAL CHECK(latitude BETWEEN -90 AND 90), longitude REAL CHECK(longitude BETWEEN -180 AND 180),
      verification_status TEXT NOT NULL, verification_method TEXT, verified_at TEXT,
      published INTEGER NOT NULL CHECK(published IN (0,1)), created_at TEXT NOT NULL,
      UNIQUE(name_key, location_key), CHECK((latitude IS NULL) = (longitude IS NULL))
    );
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY, shelter_id TEXT NOT NULL REFERENCES shelters(id) ON DELETE CASCADE,
      reviewer_name TEXT NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reviews_shelter_idx ON reviews(shelter_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY, action TEXT NOT NULL, ip_hash TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS attempts_lookup ON attempts(action, ip_hash, created_at);
    INSERT OR IGNORE INTO metadata(key, value) VALUES ('schema_version', '1');
  `);
  // Upgrade version-1 databases in place. Unknown legacy addresses stay NULL;
  // region metadata never supplies or changes a shelter's map coordinates.
  const hasRegion = db.prepare('PRAGMA table_info(shelters)').all().some(column => column.name === 'region');
  if (!hasRegion) db.exec("ALTER TABLE shelters ADD COLUMN region TEXT CHECK(region IS NULL OR region IN ('seoul','jeju'))");
  const setRegion = db.prepare('UPDATE shelters SET region = ? WHERE id = ? AND region IS NULL');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of db.prepare('SELECT id, location FROM shelters WHERE region IS NULL').all()) {
      const region = inferRegion(row.location);
      if (region) setRegion.run(region, row.id);
    }
    db.prepare("UPDATE metadata SET value = '2' WHERE key = 'schema_version'").run();
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  return db;
}

export function shelterRow(row) {
  if (!row) return null;
  const { name_key, location_key, ...publicRow } = row;
  return { ...publicRow, scored: Boolean(row.scored), published: Boolean(row.published), animal_types: JSON.parse(row.animal_types) };
}
