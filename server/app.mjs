import { createServer } from 'node:http';
import { randomBytes, randomUUID, createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, shelterRow } from './database.mjs';
import { ApiError, validateShelter, validateReview, validateEmail, validatePassword, validateId, shelterRegions } from './validation.mjs';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };
const SESSION_MS = 8 * 60 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();
const sameSecret = (a, b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(Buffer.from(hash(a), 'hex'), Buffer.from(hash(b), 'hex'));

export function createApp({ databasePath = resolve(projectRoot, 'data/shelter-finder.sqlite'), publicDirectory = resolve(projectRoot, 'outputs'), setupToken, rateLimits = {} } = {}) {
  const db = openDatabase(databasePath);
  const hasAdmins = () => Boolean(db.prepare('SELECT 1 FROM admin_users LIMIT 1').get());
  const initialSetupToken = hasAdmins() ? null : (setupToken || randomBytes(32).toString('base64url'));
  let rateSalt = db.prepare("SELECT value FROM metadata WHERE key = 'rate_salt'").get()?.value;
  if (!rateSalt) {
    rateSalt = randomBytes(32).toString('hex');
    db.prepare("INSERT INTO metadata(key, value) VALUES ('rate_salt', ?)").run(rateSalt);
  }
  const limits = {
    shelters: { limit: 5, windowMs: 3_600_000 }, reviews: { limit: 10, windowMs: 3_600_000 },
    login: { limit: 10, windowMs: 900_000 }, setup: { limit: 5, windowMs: 900_000 }, ...rateLimits
  };

  function send(res, status, value, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(value));
  }

  async function body(req) {
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] || '')) throw new ApiError(415, 'Send JSON using Content-Type: application/json.');
    let length = 0;
    const chunks = [];
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 1_100_000) throw new ApiError(413, 'Request is too large. Photos must be 750 KB or smaller.');
      chunks.push(chunk);
    }
    try {
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
      return result;
    } catch { throw new ApiError(400, 'Enter a valid JSON object.'); }
  }

  function rateLimit(req, action) {
    const { limit, windowMs } = limits[action];
    const timestamp = Date.now();
    const ip = req.socket.remoteAddress || 'unknown';
    const ipHash = createHmac('sha256', rateSalt).update(ip).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM attempts WHERE created_at < ?').run(timestamp - Math.max(86_400_000, windowMs));
      const count = db.prepare('SELECT count(*) AS total, min(created_at) AS first FROM attempts WHERE action = ? AND ip_hash = ? AND created_at > ?').get(action, ipHash, timestamp - windowMs);
      if (count.total >= limit) throw new ApiError(429, 'Too many requests. Please try again later.', Math.max(1, Math.ceil((count.first + windowMs - timestamp) / 1000)));
      db.prepare('INSERT INTO attempts(action, ip_hash, created_at) VALUES (?, ?, ?)').run(action, ipHash, timestamp);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  function session(req) {
    const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map(part => part.trim().split('=')).filter(parts => parts.length === 2));
    if (!cookies.shelter_session) return null;
    return db.prepare('SELECT admin_users.id, admin_users.email FROM sessions JOIN admin_users ON admin_users.id = sessions.user_id WHERE token_hash = ? AND expires_at > ?').get(hash(cookies.shelter_session), Date.now()) || null;
  }

  function requireAdmin(req) {
    const user = session(req);
    if (!user) throw new ApiError(401, 'Sign in with an administrator account.');
    return user;
  }

  function setSession(res, user) {
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hash(token), user.id, Date.now() + SESSION_MS);
    res.setHeader('Set-Cookie', `shelter_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`);
  }

  function writeShelter(data, existing = null, moderation = null) {
    const value = validateShelter(data, { allowLegacyRegion: Boolean(existing && existing.region === null) });
    const timestamp = now();
    const record = {
      ...value, id: existing?.id || randomUUID(), created_at: existing?.created_at || timestamp,
      scored: Number(value.scored), animal_types: JSON.stringify(value.animal_types),
      published: moderation?.published ?? 1,
      verification_status: moderation?.verification_status || 'auto-approved',
      verification_method: moderation?.verification_method || 'server-validated-submission',
      verified_at: moderation && Object.hasOwn(moderation, 'verified_at') ? moderation.verified_at : timestamp
    };
    const columns = Object.keys(record);
    if (existing) {
      db.prepare(`UPDATE shelters SET ${columns.map(column => `${column} = ?`).join(', ')} WHERE id = ?`).run(...columns.map(column => record[column]), existing.id);
    } else {
      db.prepare(`INSERT INTO shelters(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map(column => record[column]));
    }
    return shelterRow(db.prepare('SELECT * FROM shelters WHERE id = ?').get(record.id));
  }

  async function api(req, res, pathname) {
    const method = req.method;
    if (['POST', 'PATCH', 'DELETE'].includes(method)) {
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) throw new ApiError(403, 'Requests must come from this website.');
      if (req.headers['sec-fetch-site'] === 'cross-site') throw new ApiError(403, 'Cross-site requests are not allowed.');
    }
    if (method === 'GET' && pathname === '/api/health') return send(res, 200, { ok: true, database: 'sqlite', setupRequired: !hasAdmins() });
    if (method === 'GET' && pathname === '/api/shelters') {
      const regions = new URL(req.url, 'http://localhost').searchParams.getAll('region');
      if (regions.length > 1 || (regions.length === 1 && !shelterRegions.has(regions[0]))) throw new ApiError(400, 'Region must be Seoul or Jeju.');
      const rows = regions.length
        ? db.prepare('SELECT * FROM shelters WHERE published = 1 AND region = ? ORDER BY created_at DESC').all(regions[0])
        : db.prepare('SELECT * FROM shelters WHERE published = 1 ORDER BY created_at DESC').all();
      return send(res, 200, { shelters: rows.map(shelterRow) });
    }
    if (method === 'GET' && pathname === '/api/reviews') return send(res, 200, { reviews: db.prepare('SELECT reviews.* FROM reviews JOIN shelters ON shelters.id = reviews.shelter_id WHERE shelters.published = 1 ORDER BY reviews.created_at DESC').all() });
    if (method === 'POST' && pathname === '/api/shelters') {
      const input = await body(req);
      validateShelter(input);
      rateLimit(req, 'shelters');
      return send(res, 201, { shelter: writeShelter(input) });
    }
    if (method === 'POST' && pathname === '/api/reviews') {
      const input = validateReview(await body(req));
      rateLimit(req, 'reviews');
      if (!db.prepare('SELECT id FROM shelters WHERE id = ? AND published = 1').get(input.shelter_id)) throw new ApiError(404, 'This shelter is no longer published.');
      const record = { ...input, id: randomUUID(), created_at: now() };
      db.prepare('INSERT INTO reviews(id, shelter_id, reviewer_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(record.id, record.shelter_id, record.reviewer_name, record.rating, record.comment, record.created_at);
      return send(res, 201, { review: record });
    }
    if (method === 'POST' && pathname === '/api/setup/admin') {
      if (hasAdmins()) throw new ApiError(409, 'Administrator setup is already complete. Sign in at admin.html.');
      rateLimit(req, 'setup');
      const input = await body(req);
      if (hasAdmins()) throw new ApiError(409, 'Administrator setup is already complete. Sign in at admin.html.');
      if (!sameSecret(input.token, initialSetupToken)) throw new ApiError(403, 'Use the setup link printed in the server terminal.');
      const email = validateEmail(input.email);
      const password = validatePassword(input.password);
      const salt = randomBytes(16).toString('hex');
      const user = { id: randomUUID(), email };
      db.prepare('INSERT INTO admin_users(id, email, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(user.id, email, salt, scryptSync(password, salt, 64).toString('hex'), now());
      setSession(res, user);
      return send(res, 201, { user, isAdmin: true });
    }
    if (method === 'GET' && pathname === '/api/admin/session') {
      const user = session(req);
      return send(res, 200, { user, isAdmin: Boolean(user) });
    }
    if (method === 'POST' && pathname === '/api/admin/login') {
      rateLimit(req, 'login');
      const input = await body(req);
      const email = validateEmail(input.email);
      if (typeof input.password !== 'string' || input.password.length > 200) throw new ApiError(401, 'Email or password is incorrect.');
      const admin = db.prepare('SELECT * FROM admin_users WHERE email = ?').get(email);
      const candidate = scryptSync(input.password, admin?.password_salt || 'unregistered-account', 64);
      if (!admin || !timingSafeEqual(candidate, Buffer.from(admin.password_hash, 'hex'))) throw new ApiError(401, 'Email or password is incorrect.');
      const user = { id: admin.id, email: admin.email };
      setSession(res, user);
      return send(res, 200, { user, isAdmin: true });
    }
    if (method === 'POST' && pathname === '/api/admin/logout') {
      const cookie = /(?:^|;\s*)shelter_session=([^;]+)/u.exec(req.headers.cookie || '')?.[1];
      if (cookie) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(cookie));
      res.setHeader('Set-Cookie', 'shelter_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
      return send(res, 200, { ok: true });
    }
    if (pathname.startsWith('/api/admin/')) {
      requireAdmin(req);
      if (method === 'GET' && pathname === '/api/admin/shelters') return send(res, 200, { shelters: db.prepare('SELECT * FROM shelters ORDER BY created_at DESC').all().map(shelterRow) });
      if (method === 'GET' && pathname === '/api/admin/reviews') return send(res, 200, { reviews: db.prepare('SELECT * FROM reviews ORDER BY created_at DESC').all() });
      if (method === 'GET' && pathname === '/api/admin/export') return send(res, 200, {
        version: 1, exportedAt: now(), shelters: db.prepare('SELECT * FROM shelters ORDER BY created_at').all().map(shelterRow), reviews: db.prepare('SELECT * FROM reviews ORDER BY created_at').all()
      }, { 'Content-Disposition': `attachment; filename="shelter-finder-${now().slice(0, 10)}.json"` });
      const shelterMatch = /^\/api\/admin\/shelters\/([^/]+)$/u.exec(pathname);
      const reviewMatch = /^\/api\/admin\/reviews\/([^/]+)$/u.exec(pathname);
      if (shelterMatch && ['PATCH', 'DELETE'].includes(method)) {
        const id = validateId(shelterMatch[1]);
        const existing = db.prepare('SELECT * FROM shelters WHERE id = ?').get(id);
        if (!existing) throw new ApiError(404, 'Shelter not found.');
        if (method === 'DELETE') {
          db.prepare('DELETE FROM shelters WHERE id = ?').run(id);
          return send(res, 200, { ok: true });
        }
        const input = await body(req);
        const allowed = new Set(['name', 'contact_name', 'email', 'website', 'phone', 'location', 'region', 'main_type', 'animal_types', 'animals', 'workers', 'food', 'space', 'latitude', 'longitude', 'published', 'verification_status', 'verification_method', 'verified_at']);
        if (Object.keys(input).some(key => !allowed.has(key))) throw new ApiError(400, 'Unsupported shelter field.');
        if (Object.hasOwn(input, 'published') && typeof input.published !== 'boolean') throw new ApiError(400, 'Published must be true or false.');
        const published = Object.hasOwn(input, 'published') ? input.published : Boolean(existing.published);
        let status = input.verification_status || existing.verification_status;
        if (!['pending', 'auto-approved', 'admin-approved', 'rejected'].includes(status)) throw new ApiError(400, 'Invalid shelter status.');
        if (published && !['auto-approved', 'admin-approved'].includes(status)) status = 'admin-approved';
        if (!published && ['auto-approved', 'admin-approved'].includes(status)) status = 'pending';
        const result = writeShelter({ ...shelterRow(existing), ...input }, existing, {
          published: Number(published), verification_status: status,
          verification_method: published ? 'admin-review' : 'admin-moderation',
          verified_at: published ? now() : null
        });
        return send(res, 200, { shelter: result });
      }
      if (reviewMatch && method === 'DELETE') {
        const id = validateId(reviewMatch[1]);
        if (!db.prepare('DELETE FROM reviews WHERE id = ?').run(id).changes) throw new ApiError(404, 'Review not found.');
        return send(res, 200, { ok: true });
      }
    }
    throw new ApiError(404, 'API endpoint not found.');
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (!['GET', 'HEAD'].includes(req.method)) throw new ApiError(405, 'Method not allowed.');
      if (pathname === '/config.js') {
        res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : "window.SHELTER_BACKEND = { mode: 'local' };\n");
      }
      const root = await realpath(publicDirectory);
      const path = await realpath(resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`));
      if (!path.startsWith(root + sep) || !MIME[extname(path)]) throw new ApiError(404, 'Page not found.');
      const contents = await readFile(path);
      res.writeHead(200, { 'Content-Type': MIME[extname(path)], 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : contents);
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof ApiError) return send(res, error.status, { error: error.message }, error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {});
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed: shelters/u.test(error.message || '')) return send(res, 409, { error: 'That shelter and location are already listed.' });
      if (['ENOENT', 'ENOTDIR', 'EISDIR', 'ERR_INVALID_URL', 'URIError'].includes(error.code || error.name)) return send(res, 404, { error: 'Page not found.' });
      console.error('[Shelter Finder]', error.message);
      send(res, 500, { error: 'The request could not be completed. Please try again.' });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  let closed = false;
  return {
    server, setupToken: initialSetupToken,
    async close() {
      if (closed) return;
      closed = true;
      if (server.listening) await new Promise((resolveClose, reject) => { server.close(error => error ? reject(error) : resolveClose()); server.closeIdleConnections(); });
      db.close();
    }
  };
}
