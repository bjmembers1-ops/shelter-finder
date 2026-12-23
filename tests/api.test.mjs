import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApp } from '../server/app.mjs';

const adminEmail = 'administrator@example.test';
const adminPassword = 'Shelter-test-password-2026';

function shelter(overrides = {}) {
  return {
    name: 'Test Animal Shelter',
    contactName: 'Test Contact',
    email: 'contact@example.test',
    phone: '+82 10 1234 5678',
    website: 'https://example.test/shelter',
    region: 'jeju',
    location: 'Jeju, Republic of Korea',
    mainType: 'dogs',
    animalTypes: ['dogs', 'cats'],
    scored: false,
    animals: null,
    workers: null,
    food: null,
    space: null,
    mapDot: { lat: 33.4996, lng: 126.5312 },
    ...overrides,
  };
}

async function start(databasePath, options = {}) {
  const app = createApp({ databasePath, ...options });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return {
    ...app,
    base,
    async request(path, { method = 'GET', body, cookie, headers = {} } = {}) {
      const response = await fetch(base + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(method !== 'GET' ? { Origin: base } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('json') ? await response.json() : await response.text();
      return { response, data, status: response.status };
    },
  };
}

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'shelter-finder-test-'));
  const app = await start(join(directory, 'test.sqlite'), {
    rateLimits: {
      shelters: { limit: 100, windowMs: 60_000 },
      reviews: { limit: 100, windowMs: 60_000 },
    },
    ...options,
  });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  return app;
}

function cookieOf(response) {
  return (response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie') || '').split(';')[0];
}

async function setupAdmin(app) {
  const result = await app.request('/api/setup/admin', {
    method: 'POST', body: { token: app.setupToken, email: adminEmail, password: adminPassword },
  });
  assert.ok([200, 201].includes(result.status), JSON.stringify(result.data));
  const cookie = cookieOf(result.response);
  assert.ok(cookie, 'Administrator setup should issue a session cookie.');
  return cookie;
}

async function createShelter(app, overrides) {
  const result = await app.request('/api/shelters', { method: 'POST', body: shelter(overrides) });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.ok(result.data.shelter.id);
  return result.data.shelter;
}

test('serves an empty persistent directory and local configuration without exposing server files', async (t) => {
  const app = await fixture(t);
  const health = await app.request('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  assert.equal(health.data.database, 'sqlite');
  assert.equal(health.data.setupRequired, true);
  assert.deepEqual((await app.request('/api/shelters')).data.shelters, []);
  assert.deepEqual((await app.request('/api/reviews')).data.reviews, []);
  const home = await app.request('/');
  assert.equal(home.status, 200);
  assert.match(home.data, /Shelter Finder/);
  const config = await app.request('/config.js');
  assert.equal(config.status, 200);
  assert.match(config.data, /local/);
  assert.equal((await app.request('/server/app.mjs')).status, 404);
  assert.equal((await app.request('/data/test.sqlite')).status, 404);
  assert.equal((await app.request('/api/admin/export')).status, 401);
});

test('validates submissions, stores coordinates and blank scores, and rejects normalized duplicates', async (t) => {
  const app = await fixture(t);
  const row = await createShelter(app);
  assert.equal(row.latitude, 33.4996);
  assert.equal(row.region, 'jeju');
  assert.equal(row.longitude, 126.5312);
  assert.equal(row.animals, null);
  assert.equal(row.scored, false);
  assert.equal(row.published, true);
  assert.equal((await app.request('/api/shelters')).data.shelters[0].id, row.id);
  const duplicate = await app.request('/api/shelters', {
    method: 'POST', body: shelter({ name: '  test animal shelter  ', location: '  JEJU, REPUBLIC OF KOREA  ' }),
  });
  assert.equal(duplicate.status, 409);
  for (const invalid of [
    { name: 'x' },
    { email: 'not-an-email' },
    { website: 'javascript:alert(1)' },
    { animalTypes: ['unicorns'] },
    { mainType: 'dogs', animalTypes: ['cats'] },
    { mapDot: { lat: 100, lng: 120 } },
    { mapDot: { lat: 33.5 } },
    { scored: true, animals: 26 },
    { photo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
  ]) {
    const response = await app.request('/api/shelters', {
      method: 'POST', body: shelter({ name: 'A different valid shelter', ...invalid }),
    });
    assert.equal(response.status, 400, `Should reject ${JSON.stringify(invalid)}: ${JSON.stringify(response.data)}`);
  }
  assert.equal((await app.request('/api/shelters')).data.shelters.length, 1);
});

test('setup is single-use, sessions require administrator authentication, and logout revokes the session', async (t) => {
  const app = await fixture(t);
  const initial = await app.request('/api/admin/session');
  assert.equal(initial.data.isAdmin, false);
  assert.equal((await app.request('/api/admin/shelters')).status, 401);
  const badSetup = await app.request('/api/setup/admin', {
    method: 'POST', body: { token: 'incorrect', email: adminEmail, password: adminPassword },
  });
  assert.ok([400, 403].includes(badSetup.status));
  const cookie = await setupAdmin(app);
  assert.match(cookie, /=.+/);
  assert.match((await app.request('/api/admin/session', { cookie })).data.user.email, /administrator/);
  assert.equal((await app.request('/api/health')).data.setupRequired, false);
  const repeated = await app.request('/api/setup/admin', {
    method: 'POST', body: { token: app.setupToken, email: 'another@example.test', password: adminPassword },
  });
  assert.ok([403, 409].includes(repeated.status));
  const badLogin = await app.request('/api/admin/login', {
    method: 'POST', body: { email: adminEmail, password: 'incorrect-password' },
  });
  assert.equal(badLogin.status, 401);
  const login = await app.request('/api/admin/login', {
    method: 'POST', body: { email: adminEmail, password: adminPassword },
  });
  assert.equal(login.status, 200);
  const loginCookie = cookieOf(login.response);
  assert.equal((await app.request('/api/admin/shelters', { cookie: loginCookie })).status, 200);
  assert.equal((await app.request('/api/admin/logout', { method: 'POST', cookie: loginCookie })).status, 200);
  assert.equal((await app.request('/api/admin/shelters', { cookie: loginCookie })).status, 401);
  assert.equal((await app.request('/api/admin/shelters', { cookie: 'shelter_session=forged' })).status, 401);
});

test('reviews and moderation honor visibility and deleting a shelter cascades its reviews', async (t) => {
  const app = await fixture(t);
  const row = await createShelter(app);
  const reviewBody = { shelterId: row.id, name: 'Visitor', rating: 5, comment: 'Clear contact information and helpful staff.' };
  const review = await app.request('/api/reviews', { method: 'POST', body: reviewBody });
  assert.equal(review.status, 201, JSON.stringify(review.data));
  assert.equal((await app.request('/api/reviews')).data.reviews.length, 1);
  for (const patch of [{ rating: 0 }, { rating: 6 }, { rating: 4.5 }, { name: 'x' }, { comment: 'x' }]) {
    assert.equal((await app.request('/api/reviews', { method: 'POST', body: { ...reviewBody, ...patch } })).status, 400);
  }
  assert.equal((await app.request(`/api/admin/shelters/${row.id}`, { method: 'PATCH', body: { published: false } })).status, 401);
  const cookie = await setupAdmin(app);
  const hidden = await app.request(`/api/admin/shelters/${row.id}`, {
    method: 'PATCH', cookie, body: { published: false, verification_status: 'rejected', latitude: 33.25, longitude: 126.25 },
  });
  assert.equal(hidden.status, 200, JSON.stringify(hidden.data));
  assert.equal((await app.request('/api/shelters')).data.shelters.length, 0);
  assert.equal((await app.request('/api/reviews')).data.reviews.length, 0);
  assert.equal((await app.request('/api/admin/reviews', { cookie })).data.reviews.length, 1);
  const hiddenReview = await app.request('/api/reviews', { method: 'POST', body: reviewBody });
  assert.ok([400, 404].includes(hiddenReview.status));
  const restored = await app.request(`/api/admin/shelters/${row.id}`, {
    method: 'PATCH', cookie, body: { published: true, verification_status: 'admin-approved' },
  });
  assert.equal(restored.status, 200);
  const publicRow = (await app.request('/api/shelters')).data.shelters[0];
  assert.equal(publicRow.latitude, 33.25);
  assert.equal((await app.request('/api/reviews')).data.reviews.length, 1);
  const exportResult = await app.request('/api/admin/export', { cookie });
  assert.equal(exportResult.status, 200);
  assert.equal(exportResult.data.version, 1);
  assert.equal(exportResult.data.shelters.length, 1);
  assert.equal(exportResult.data.reviews.length, 1);
  assert.ok(!JSON.stringify(exportResult.data).includes(adminPassword));
  assert.ok(!Object.hasOwn(exportResult.data, 'sessions'));
  assert.equal((await app.request(`/api/admin/reviews/${review.data.review.id}`, { method: 'DELETE', cookie })).status, 200);
  assert.equal((await app.request('/api/reviews')).data.reviews.length, 0);
  assert.equal((await app.request('/api/reviews', { method: 'POST', body: reviewBody })).status, 201);
  assert.equal((await app.request(`/api/admin/shelters/${row.id}`, { method: 'DELETE', cookie })).status, 200);
  assert.equal((await app.request('/api/admin/reviews', { cookie })).data.reviews.length, 0);
});

test('database records and administrator credentials survive application restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'shelter-finder-restart-'));
  const path = join(directory, 'persistent.sqlite');
  let app = await start(path);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const row = await createShelter(app);
  await setupAdmin(app);
  const review = await app.request('/api/reviews', {
    method: 'POST', body: { shelterId: row.id, name: 'Persistent visitor', rating: 4, comment: 'This review must survive restart.' },
  });
  assert.equal(review.status, 201);
  await app.close();
  app = await start(path);
  assert.equal(app.setupToken, null);
  assert.equal((await app.request('/api/shelters')).data.shelters[0].id, row.id);
  assert.equal((await app.request('/api/reviews')).data.reviews[0].id, review.data.review.id);
  const login = await app.request('/api/admin/login', { method: 'POST', body: { email: adminEmail, password: adminPassword } });
  assert.equal(login.status, 200);
});

test('rate limiting applies to public shelter and review submissions', async (t) => {
  const app = await fixture(t, {
    rateLimits: { shelters: { limit: 2, windowMs: 60_000 }, reviews: { limit: 2, windowMs: 60_000 } },
  });
  const row = await createShelter(app);
  await createShelter(app, { name: 'Second Test Shelter' });
  const blocked = await app.request('/api/shelters', { method: 'POST', body: shelter({ name: 'Third Test Shelter' }) });
  assert.equal(blocked.status, 429);
  for (let index = 0; index < 2; index += 1) {
    assert.equal((await app.request('/api/reviews', {
      method: 'POST', body: { shelterId: row.id, name: 'Visitor', rating: 4, comment: `Useful review number ${index}` },
    })).status, 201);
  }
  assert.equal((await app.request('/api/reviews', {
    method: 'POST', body: { shelterId: row.id, name: 'Visitor', rating: 4, comment: 'One review too many' },
  })).status, 429);
});

test('rejects cross-origin writes and invalid JSON without changing data', async (t) => {
  const app = await fixture(t);
  const crossOrigin = await app.request('/api/shelters', {
    method: 'POST', body: shelter(), headers: { Origin: 'https://untrusted.example.test' },
  });
  assert.equal(crossOrigin.status, 403);
  const malformed = await fetch(app.base + '/api/shelters', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: '{broken',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual((await app.request('/api/shelters')).data.shelters, []);
});
