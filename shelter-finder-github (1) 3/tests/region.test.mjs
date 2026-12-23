import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.mjs';
import { openDatabase } from '../server/database.mjs';
import { inferRegion, validateShelter } from '../server/validation.mjs';

const draft = (values = {}) => ({
  name: 'Regional shelter', contactName: 'Contact person', email: 'contact@example.test',
  phone: '02-123-4567', location: 'Seoul, South Korea', mainType: 'dogs', animalTypes: ['dogs'], ...values,
});
async function start(path) {
  const app = createApp({ databasePath: path, rateLimits: { shelters: { limit: 100, windowMs: 60000 } } });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { ...app, async request(path, { method = 'GET', body, cookie } = {}) {
    const response = await fetch(base + path, {
      method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(method !== 'GET' ? { Origin: base } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json(), response };
  } };
}
async function admin(app) {
  const result = await app.request('/api/setup/admin', { method: 'POST', body: { token: app.setupToken, email: 'admin@example.test', password: 'Regional-test-password-2026' } });
  assert.equal(result.status, 201);
  return result.response.headers.get('set-cookie').split(';')[0];
}
function makeLegacy(path) {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);
    INSERT INTO metadata VALUES('schema_version','1');
    CREATE TABLE shelters (
      id TEXT PRIMARY KEY,name TEXT NOT NULL,name_key TEXT NOT NULL,contact_name TEXT NOT NULL,
      email TEXT NOT NULL,website TEXT,phone TEXT NOT NULL,location TEXT NOT NULL,location_key TEXT NOT NULL,photo TEXT,
      scored INTEGER NOT NULL,main_type TEXT NOT NULL,animal_types TEXT NOT NULL,
      animals INTEGER,workers INTEGER,food INTEGER,space INTEGER,latitude REAL,longitude REAL,
      verification_status TEXT NOT NULL,verification_method TEXT,verified_at TEXT,published INTEGER NOT NULL,created_at TEXT NOT NULL,
      UNIQUE(name_key,location_key));`);
  const ids = [];
  for (const location of ['Seoul, South Korea', '서귀포시 중앙로', 'Legacy address', 'Seoul and Jeju branches']) {
    const id = randomUUID(); ids.push(id);
    db.prepare(`INSERT INTO shelters(id,name,name_key,contact_name,email,phone,location,location_key,scored,main_type,animal_types,verification_status,published,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, 'Legacy ' + location, ('Legacy ' + location).toLowerCase(), 'Contact person', 'legacy@example.test', '+82 10 1234 5678', location, location.toLowerCase(), 0, 'dogs', '["dogs"]', 'auto-approved', 1, new Date().toISOString());
  }
  db.close();
  return ids;
}

test('infers only unambiguous Seoul and Jeju labels and rejects explicit invalid regions', () => {
  for (const [location, region] of [['Seoul-si, South Korea', 'seoul'], ['서울특별시 종로구', 'seoul'], ['Jeju-si, South Korea', 'jeju'], ['제주시 연동', 'jeju'], ['Seogwipo, South Korea', 'jeju'], ['서귀포시 중앙로', 'jeju']]) {
    assert.equal(inferRegion(location), region);
    assert.equal(validateShelter(draft({ location })).region, region);
  }
  assert.equal(inferRegion('Seoul and Jeju branches'), null);
  assert.equal(inferRegion('Unspecified location'), null);
  for (const region of ['busan', 'Seoul', '', null, 1]) assert.throws(() => validateShelter(draft({ region })), /Region must be/);
  assert.throws(() => validateShelter(draft({ location: 'Unspecified location' })), /Choose Seoul or Jeju/);
});

test('Seoul/Jeju registrations accept Korean phones, filter by region, and survive restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'shelter-regions-'));
  const path = join(directory, 'data.sqlite');
  let app = await start(path);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const seoul = await app.request('/api/shelters', { method: 'POST', body: draft({ region: 'seoul' }) });
  const jeju = await app.request('/api/shelters', { method: 'POST', body: draft({ name: 'Jeju shelter', location: '서귀포시 중앙로', phone: '064-123-4567' }) });
  const mobile = await app.request('/api/shelters', { method: 'POST', body: draft({ name: 'Mobile contact shelter', region: 'jeju', location: 'Jeju-si, South Korea', phone: '+82 10 9876 5432' }) });
  assert.equal(seoul.status, 201, JSON.stringify(seoul.data));
  assert.equal(jeju.status, 201, JSON.stringify(jeju.data));
  assert.equal(mobile.status, 201, JSON.stringify(mobile.data));
  assert.equal(seoul.data.shelter.region, 'seoul');
  assert.equal(jeju.data.shelter.region, 'jeju');
  assert.equal(seoul.data.shelter.latitude, null);
  assert.equal(jeju.data.shelter.longitude, null);
  assert.equal((await app.request('/api/shelters?region=seoul')).data.shelters.length, 1);
  assert.equal((await app.request('/api/shelters?region=jeju')).data.shelters.length, 2);
  assert.equal((await app.request('/api/shelters')).data.shelters.length, 3);
  for (const query of ['busan', '', 'Seoul', 'seoul&region=jeju']) assert.equal((await app.request('/api/shelters?region=' + query)).status, 400);
  for (const patch of [{ region: 'busan' }, { region: null }, { region: '' }, { location: 'Unknown district' }]) {
    assert.equal((await app.request('/api/shelters', { method: 'POST', body: draft({ name: 'Invalid region shelter', ...patch }) })).status, 400);
  }
  const cookie = await admin(app);
  assert.equal((await app.request('/api/admin/shelters/' + seoul.data.shelter.id, { method: 'PATCH', cookie, body: { region: null } })).status, 400);
  const moved = await app.request('/api/admin/shelters/' + seoul.data.shelter.id, { method: 'PATCH', cookie, body: { region: 'jeju', location: 'Jeju-si, South Korea' } });
  assert.equal(moved.status, 200);
  assert.equal((await app.request('/api/shelters?region=seoul')).data.shelters.length, 0);
  await app.close();
  app = await start(path);
  assert.equal((await app.request('/api/shelters?region=jeju')).data.shelters.length, 3);
  assert.equal((await app.request('/api/shelters')).data.shelters.find(row => row.id === seoul.data.shelter.id).region, 'jeju');
});

test('version-1 migration backfills clear labels, preserves unknown records and coordinates, and allows legacy admin edits', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'shelter-legacy-region-'));
  const path = join(directory, 'legacy.sqlite');
  const ids = makeLegacy(path);
  const db = openDatabase(path);
  assert.equal(db.prepare("SELECT value FROM metadata WHERE key='schema_version'").get().value, '2');
  const rows = ids.map(id => db.prepare('SELECT * FROM shelters WHERE id=?').get(id));
  assert.deepEqual(rows.map(row => row.region), ['seoul', 'jeju', null, null]);
  assert.ok(rows.every(row => row.latitude === null && row.longitude === null));
  db.close();
  const app = await start(path);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  assert.equal((await app.request('/api/shelters')).data.shelters.length, 4);
  assert.equal((await app.request('/api/shelters?region=seoul')).data.shelters.length, 1);
  assert.equal((await app.request('/api/shelters?region=jeju')).data.shelters.length, 1);
  const cookie = await admin(app);
  const edited = await app.request('/api/admin/shelters/' + ids[2], { method: 'PATCH', cookie, body: { phone: '02-987-6543' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal(edited.data.shelter.region, null);
  assert.equal(edited.data.shelter.latitude, null);
  const classified = await app.request('/api/admin/shelters/' + ids[2], { method: 'PATCH', cookie, body: { region: 'seoul' } });
  assert.equal(classified.status, 200);
  assert.equal(classified.data.shelter.region, 'seoul');
  assert.equal((await app.request('/api/shelters?region=seoul')).data.shelters.length, 2);
});
